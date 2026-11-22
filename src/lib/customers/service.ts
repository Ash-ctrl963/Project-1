import { and, eq, sql, desc } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { customers, orders, type Customer } from "@/db/schema";
import { normalisePhone } from "@/lib/customers/phone";

/** Orders that never turned into a sale don't count towards spend. */
const COUNTED = sql`${orders.status} NOT IN ('CANCELLED','REFUNDED')`;

/**
 * Finds or creates the customer for a guest checkout, inside the order's
 * own transaction so a rolled-back order leaves no stray customer behind.
 * Returns null (guest stays anonymous) when no usable phone was given.
 * Name/email are refreshed to the latest non-empty values the guest typed.
 */
export async function upsertCustomerForOrder(
  tx: Tx,
  restaurantId: string,
  input: { phone?: string | null; name?: string | null; email?: string | null }
): Promise<string | null> {
  const phone = normalisePhone(input.phone);
  if (!phone) return null;

  const [row] = await tx
    .insert(customers)
    .values({
      id: createId(),
      restaurantId,
      phone,
      name: input.name ?? null,
      email: input.email ?? null,
    })
    .onConflictDoUpdate({
      target: [customers.restaurantId, customers.phone],
      set: {
        // COALESCE keeps the old value when this order didn't supply one.
        name: sql`COALESCE(${input.name ?? null}, ${customers.name})`,
        email: sql`COALESCE(${input.email ?? null}, ${customers.email})`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: customers.id });
  return row?.id ?? null;
}

export interface CustomerSummary {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  orderCount: number;
  totalSpentCents: number;
  avgOrderCents: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  isRepeat: boolean;
}

export class CustomerNotFoundError extends Error {
  constructor() {
    super("Customer not found");
    this.name = "CustomerNotFoundError";
  }
}

const SUMMARY_SELECT = {
  id: customers.id,
  name: customers.name,
  phone: customers.phone,
  email: customers.email,
  orderCount: sql<number>`count(${orders.id}) filter (where ${COUNTED})::int`,
  totalSpentCents: sql<number>`coalesce(sum(${orders.totalCents}) filter (where ${COUNTED}), 0)::int`,
  firstOrderAt: sql<Date | null>`min(${orders.placedAt}) filter (where ${COUNTED})`,
  lastOrderAt: sql<Date | null>`max(${orders.placedAt}) filter (where ${COUNTED})`,
};

function toSummary(r: {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  orderCount: number;
  totalSpentCents: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
}): CustomerSummary {
  return {
    ...r,
    avgOrderCents: r.orderCount > 0 ? Math.round(r.totalSpentCents / r.orderCount) : 0,
    isRepeat: r.orderCount >= 2,
  };
}

export async function listCustomers(
  restaurantId: string,
  options: { search?: string; sort?: "recent" | "spend" | "orders"; limit?: number } = {}
): Promise<CustomerSummary[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const search = options.search?.trim();
    const where = and(
      eq(customers.restaurantId, restaurantId),
      search
        ? sql`(${customers.phone} ILIKE ${"%" + search.replace(/[%_]/g, "") + "%"}
              OR ${customers.name} ILIKE ${"%" + search.replace(/[%_]/g, "") + "%"})`
        : undefined
    );
    const order =
      options.sort === "spend"
        ? desc(sql`coalesce(sum(${orders.totalCents}) filter (where ${COUNTED}), 0)`)
        : options.sort === "orders"
          ? desc(sql`count(${orders.id}) filter (where ${COUNTED})`)
          : desc(sql`max(${orders.placedAt})`);
    const rows = await tx
      .select(SUMMARY_SELECT)
      .from(customers)
      .leftJoin(orders, eq(orders.customerId, customers.id))
      .where(where)
      .groupBy(customers.id)
      .orderBy(order)
      .limit(Math.min(options.limit ?? 100, 500));
    return rows.map(toSummary);
  });
}

export interface CustomerDetail {
  customer: CustomerSummary;
  orders: {
    id: string;
    orderNumber: string;
    status: string;
    totalCents: number;
    placedAt: Date;
  }[];
}

export async function getCustomerDetail(
  restaurantId: string,
  customerId: string
): Promise<CustomerDetail> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [row] = await tx
      .select(SUMMARY_SELECT)
      .from(customers)
      .leftJoin(orders, eq(orders.customerId, customers.id))
      .where(and(eq(customers.id, customerId), eq(customers.restaurantId, restaurantId)))
      .groupBy(customers.id);
    if (!row) throw new CustomerNotFoundError();

    const history = await tx
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        totalCents: orders.totalCents,
        placedAt: orders.placedAt,
      })
      .from(orders)
      .where(and(eq(orders.customerId, customerId), eq(orders.restaurantId, restaurantId)))
      .orderBy(desc(orders.placedAt))
      .limit(100);
    return { customer: toSummary(row), orders: history };
  });
}

export type { Customer };
