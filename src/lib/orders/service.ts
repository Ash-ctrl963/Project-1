import { eq, and, desc, sql, inArray, count } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { randomBytes } from "node:crypto";
import { withRlsContext, type Tx } from "@/db/client";
import {
  orders,
  orderItems,
  orderItemAddons,
  orderStatusEvents,
  couponRedemptions,
  coupons,
  tables,
  type OrderStatus,
  type Role,
} from "@/db/schema";
import { priceCart } from "@/lib/guest/cart";
import { findApplicableCouponByCode } from "@/lib/coupons/service";
import { publish } from "@/lib/realtime/bus";
import { upsertCustomerForOrder } from "@/lib/customers/service";
import {
  assertTransitionAllowed,
  tableStatusForOrderStatus,
} from "@/lib/orders/stateMachine";
import type { PlaceOrderInput } from "@/lib/validation/orders";

export class OrderNotFoundError extends Error {
  constructor() {
    super("Order not found");
    this.name = "OrderNotFoundError";
  }
}

export class CouponUsageLimitReachedError extends Error {
  constructor(public readonly code: string) {
    super(`Coupon ${code} has reached its usage limit`);
    this.name = "CouponUsageLimitReachedError";
  }
}

export class EmptyOrderError extends Error {
  constructor() {
    super("An order needs at least one item");
    this.name = "EmptyOrderError";
  }
}

/** Same rationale as Phase 2's table tokens: high-entropy, not enumerable. */
function generateTrackingToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Per-restaurant human-facing order number.
 *
 * Derived by counting today's orders for this restaurant *inside the
 * creating transaction*, so two concurrent checkouts can't read the same
 * count -- and backstopped by the (restaurant_id, order_number) unique
 * index, which turns any residual race into a caught error rather than two
 * orders sharing a number. Resets daily, which is what staff expect when
 * calling out "order 14" across a service.
 */
async function nextOrderNumber(tx: Tx, restaurantId: string): Promise<string> {
  // Serialise number allocation per restaurant. Without this, concurrent
  // checkouts (a lunch rush) all count the same rows, pick the same number,
  // and all but one die on the unique index -- found by the Phase 10
  // concurrency test (12 of 15 simultaneous orders failed). A transaction-
  // scoped advisory lock is released automatically at commit/rollback, so
  // the next order counts only after this one is visible. It is keyed on the
  // restaurant, so different restaurants never wait on each other.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"order-number:" + restaurantId}))`);
  const [row] = await tx
    .select({ value: count() })
    .from(orders)
    .where(
      and(
        eq(orders.restaurantId, restaurantId),
        sql`${orders.placedAt} >= date_trunc('day', now())`
      )
    );
  const sequence = (row?.value ?? 0) + 1;
  return String(sequence).padStart(3, "0");
}

export interface PlacedOrder {
  id: string;
  orderNumber: string;
  trackingToken: string;
  status: OrderStatus;
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
}

/**
 * Creates an order from a guest's cart.
 *
 * Every price is recomputed by priceCart() from the live menu -- the client
 * sends only ids and quantities, exactly as in Phase 4, so a tampered total
 * in the request body is structurally impossible to honour. What's written
 * is then a SNAPSHOT of those computed values (see schema.ts's snapshot
 * rule): a later menu edit can never rewrite this order's history.
 *
 * The whole write is one transaction: order, line items, add-ons, the
 * initial status event, the coupon redemption, and the table status update
 * all commit together or not at all. The realtime NOTIFY is published inside
 * it too, so the dashboard is only ever told about an order that committed.
 */
export async function placeOrder(
  slug: string,
  input: PlaceOrderInput
): Promise<PlacedOrder> {
  if (input.items.length === 0) throw new EmptyOrderError();

  // Price first (this also re-validates the table token and every item),
  // outside the write transaction -- the same single-transaction discipline
  // Phase 4's cart.ts established.
  const priced = await priceCart(slug, {
    tableToken: input.tableToken,
    items: input.items,
    couponCode: input.couponCode,
  });

  // A coupon the guest typed that turned out not to apply must not silently
  // become "no discount" at checkout -- surface it rather than charging a
  // different total than the cart showed.
  if (input.couponCode && priced.couponError) {
    throw new Error(priced.couponError);
  }

  const restaurantId = priced.restaurant.id;
  const coupon = priced.coupon
    ? await findApplicableCouponByCode(restaurantId, priced.coupon.code)
    : null;

  return withRlsContext({ restaurantId }, async (tx) => {
    // Usage limit is enforced HERE, inside the transaction, rather than at
    // pricing time: counting redemptions and inserting the new one must be
    // atomic or two simultaneous checkouts could both pass a limit of 1.
    if (coupon && coupon.usageLimit != null) {
      // Lock the coupon row so concurrent checkouts queue here. Counting
      // alone isn't enough: under READ COMMITTED, N simultaneous orders all
      // see "0 redemptions" and all pass a limit of 1 (reproduced by the
      // Phase 10 concurrency test: 8 of 8 succeeded). The lock is released at
      // commit, by which point this order's redemption row is visible.
      await tx.select({ id: coupons.id }).from(coupons).where(eq(coupons.id, coupon.id)).for("update");
      const [row] = await tx
        .select({ value: count() })
        .from(couponRedemptions)
        .where(eq(couponRedemptions.couponId, coupon.id));
      if ((row?.value ?? 0) >= coupon.usageLimit) {
        throw new CouponUsageLimitReachedError(coupon.code);
      }
    }

    // Phase 8: repeat-customer tracking, only when the guest gave a phone.
    const customerId = await upsertCustomerForOrder(tx, restaurantId, {
      phone: input.customerPhone,
      name: input.customerName,
      email: input.customerEmail,
    });

    const orderId = createId();
    const orderNumber = await nextOrderNumber(tx, restaurantId);
    const trackingToken = generateTrackingToken();

    const [order] = await tx
      .insert(orders)
      .values({
        id: orderId,
        restaurantId,
        branchId: priced.branch.id,
        tableId: priced.table.id,
        orderNumber,
        trackingToken,
        status: "PENDING",
        paymentStatus: "UNPAID",
        subtotalCents: priced.subtotalCents,
        taxCents: priced.taxCents,
        discountCents: priced.discountCents,
        totalCents: priced.totalCents,
        couponCode: priced.coupon?.code ?? null,
        customerName: input.customerName ?? null,
        customerPhone: input.customerPhone ?? null,
        customerEmail: input.customerEmail ?? null,
        customerId,
        notes: input.notes ?? null,
      })
      .returning();
    if (!order) throw new Error("Failed to create order");

    for (const line of priced.lines) {
      const orderItemId = createId();
      // Per-line tax, recomputed the same way priceCart does, so the sum of
      // the lines always reconciles with the order's tax total.
      const lineTaxCents =
        priced.taxCents === 0
          ? 0
          : Math.floor((line.lineSubtotalCents * priced.taxCents) / priced.subtotalCents);

      await tx.insert(orderItems).values({
        id: orderItemId,
        restaurantId,
        orderId,
        menuItemId: line.menuItemId,
        categoryId: line.categoryId,
        variantId: line.variantId,
        nameSnapshot: line.name,
        variantNameSnapshot: line.variantName,
        unitPriceCents: line.unitPriceCents,
        quantity: line.quantity,
        lineSubtotalCents: line.lineSubtotalCents,
        taxCents: lineTaxCents,
        notes: line.notes,
      });

      for (let i = 0; i < line.addonIds.length; i++) {
        await tx.insert(orderItemAddons).values({
          id: createId(),
          restaurantId,
          orderItemId,
          addonId: line.addonIds[i]!,
          nameSnapshot: line.addonNames[i] ?? "",
          priceCents: line.addonPriceCents[i] ?? 0,
        });
      }
    }

    await tx.insert(orderStatusEvents).values({
      id: createId(),
      restaurantId,
      orderId,
      fromStatus: null, // creation has no prior state
      toStatus: "PENDING",
      actorUserId: null, // placed by a guest, not a staff member
    });

    if (coupon && priced.coupon) {
      await tx.insert(couponRedemptions).values({
        id: createId(),
        restaurantId,
        couponId: coupon.id,
        orderId,
        discountCents: priced.coupon.discountCents,
        customerPhone: input.customerPhone ?? null,
      });
    }

    const newTableStatus = tableStatusForOrderStatus("PENDING");
    if (newTableStatus) {
      await tx
        .update(tables)
        .set({ status: newTableStatus, updatedAt: new Date() })
        .where(and(eq(tables.id, priced.table.id), eq(tables.restaurantId, restaurantId)));
    }

    await publish(tx, { type: "order.created", restaurantId, orderId });

    return {
      id: order.id,
      orderNumber: order.orderNumber,
      trackingToken: order.trackingToken,
      status: order.status,
      subtotalCents: order.subtotalCents,
      taxCents: order.taxCents,
      discountCents: order.discountCents,
      totalCents: order.totalCents,
    };
  });
}

export interface OrderDetail {
  order: typeof orders.$inferSelect;
  items: (typeof orderItems.$inferSelect & {
    addons: (typeof orderItemAddons.$inferSelect)[];
  })[];
  events: (typeof orderStatusEvents.$inferSelect)[];
}

async function loadOrderDetail(tx: Tx, order: typeof orders.$inferSelect): Promise<OrderDetail> {
  const items = await tx
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const itemIds = items.map((i) => i.id);
  const addons = itemIds.length
    ? await tx.select().from(orderItemAddons).where(inArray(orderItemAddons.orderItemId, itemIds))
    : [];

  const events = await tx
    .select()
    .from(orderStatusEvents)
    .where(eq(orderStatusEvents.orderId, order.id))
    .orderBy(orderStatusEvents.createdAt);

  return {
    order,
    items: items.map((item) => ({
      ...item,
      addons: addons.filter((a) => a.orderItemId === item.id),
    })),
    events,
  };
}

/**
 * Loads items, add-ons and status events for MANY orders in 3 queries total,
 * instead of 3 per order (listOrders was 94 queries for 30 orders -- every
 * dashboard refresh, which also fires on every realtime event).
 */
async function loadOrderDetails(
  tx: Tx,
  orderRows: (typeof orders.$inferSelect)[]
): Promise<OrderDetail[]> {
  if (orderRows.length === 0) return [];
  const orderIds = orderRows.map((o) => o.id);

  const items = await tx.select().from(orderItems).where(inArray(orderItems.orderId, orderIds));
  const itemIds = items.map((i) => i.id);
  const addons = itemIds.length
    ? await tx.select().from(orderItemAddons).where(inArray(orderItemAddons.orderItemId, itemIds))
    : [];
  const events = await tx
    .select()
    .from(orderStatusEvents)
    .where(inArray(orderStatusEvents.orderId, orderIds))
    .orderBy(orderStatusEvents.createdAt);

  const addonsByItem = new Map<string, (typeof addons)[number][]>();
  for (const a of addons) {
    const list = addonsByItem.get(a.orderItemId);
    if (list) list.push(a);
    else addonsByItem.set(a.orderItemId, [a]);
  }
  const itemsByOrder = new Map<string, OrderDetail["items"]>();
  for (const item of items) {
    const withAddons = { ...item, addons: addonsByItem.get(item.id) ?? [] };
    const list = itemsByOrder.get(item.orderId);
    if (list) list.push(withAddons);
    else itemsByOrder.set(item.orderId, [withAddons]);
  }
  const eventsByOrder = new Map<string, (typeof events)[number][]>();
  for (const e of events) {
    const list = eventsByOrder.get(e.orderId);
    if (list) list.push(e);
    else eventsByOrder.set(e.orderId, [e]);
  }

  return orderRows.map((order) => ({
    order,
    items: itemsByOrder.get(order.id) ?? [],
    events: eventsByOrder.get(order.id) ?? [],
  }));
}

/** Staff-side: every order for a restaurant, newest first. */
export async function listOrders(
  restaurantId: string,
  options: { status?: OrderStatus; branchId?: string; limit?: number } = {}
): Promise<OrderDetail[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const conditions = [eq(orders.restaurantId, restaurantId)];
    if (options.status) conditions.push(eq(orders.status, options.status));
    if (options.branchId) conditions.push(eq(orders.branchId, options.branchId));

    const rows = await tx
      .select()
      .from(orders)
      .where(and(...conditions))
      .orderBy(desc(orders.placedAt))
      .limit(options.limit ?? 100);

    return loadOrderDetails(tx, rows);
  });
}

export async function getOrderById(
  restaurantId: string,
  orderId: string
): Promise<OrderDetail> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
      .limit(1);
    if (!order) throw new OrderNotFoundError();
    return loadOrderDetail(tx, order);
  });
}

/**
 * Guest-side: resolve an order from the tracking token handed out at
 * checkout. Uses the RLS carve-out in drizzle/0010_rls_orders.sql -- the
 * token is the credential, and it's read-only.
 */
export async function getOrderByTrackingToken(trackingToken: string): Promise<OrderDetail> {
  return withRlsContext({ lookupOrderToken: trackingToken }, async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.trackingToken, trackingToken))
      .limit(1);
    if (!order) throw new OrderNotFoundError();

    // The carve-out only exposes the `orders` row itself. Re-scope to that
    // order's restaurant to read its line items under the normal tenant
    // policy, rather than widening the carve-out to every child table.
    return withRlsContext({ restaurantId: order.restaurantId }, (tx2) =>
      loadOrderDetail(tx2, order)
    );
  });
}

/**
 * Staff-side status transition. Validity and role permission are both
 * checked by the pure state machine before anything is written, and the
 * order row, its status event, and the table's status all move together.
 */
export async function updateOrderStatus(
  restaurantId: string,
  orderId: string,
  toStatus: OrderStatus,
  actor: { userId: string; role: Role },
  note?: string
): Promise<typeof orders.$inferSelect> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
      .limit(1);
    if (!order) throw new OrderNotFoundError();

    assertTransitionAllowed(order.status, toStatus, actor.role);

    const [updated] = await tx
      .update(orders)
      .set({
        status: toStatus,
        // Recording a manual payment is the one transition that also moves
        // payment state; Phase 6 replaces this with verified webhook data.
        ...(toStatus === "PAID" ? { paymentStatus: "PAID" as const } : {}),
        ...(toStatus === "REFUNDED" ? { paymentStatus: "REFUNDED" as const } : {}),
        ...(toStatus === "COMPLETED" ? { completedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();
    if (!updated) throw new OrderNotFoundError();

    await tx.insert(orderStatusEvents).values({
      id: createId(),
      restaurantId,
      orderId,
      fromStatus: order.status,
      toStatus,
      actorUserId: actor.userId,
      note: note ?? null,
    });

    const newTableStatus = tableStatusForOrderStatus(toStatus);
    if (newTableStatus) {
      await tx
        .update(tables)
        .set({ status: newTableStatus, updatedAt: new Date() })
        .where(and(eq(tables.id, order.tableId), eq(tables.restaurantId, restaurantId)));

      await publish(tx, { type: "table.updated", restaurantId, tableId: order.tableId });
    }

    await publish(tx, {
      type: "order.updated",
      restaurantId,
      orderId,
      status: toStatus,
    });

    return updated;
  });
}

/** How many times a coupon has actually been redeemed. */
export async function countCouponRedemptions(
  restaurantId: string,
  couponId: string
): Promise<number> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [row] = await tx
      .select({ value: count() })
      .from(couponRedemptions)
      .where(
        and(
          eq(couponRedemptions.couponId, couponId),
          eq(couponRedemptions.restaurantId, restaurantId)
        )
      );
    return row?.value ?? 0;
  });
}

// Re-exported so callers don't need to import from two modules to handle
// the full set of errors placeOrder can raise.
export { coupons };
