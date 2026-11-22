import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import { createCoupon } from "@/lib/coupons/service";
import { placeOrder } from "@/lib/orders/service";
import { listCustomers, getCustomerDetail, CustomerNotFoundError } from "@/lib/customers/service";
import { getAnalytics, getRestaurantTimezone } from "@/lib/analytics/service";
import { resolveRange } from "@/lib/analytics/range";
import { withRlsContext } from "@/db/client";
import { orders, customers } from "@/db/schema";

async function seed(overrides?: { email?: string; name?: string }) {
  const { user, restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: overrides?.email ?? "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: overrides?.name ?? "Bistro One",
  });
  const t1 = await createTable(restaurant.id, { branchId: branch.id, name: "T1" });
  const t2 = await createTable(restaurant.id, { branchId: branch.id, name: "T2" });
  const coffee = await createCategory(restaurant.id, { name: "Coffee" });
  const food = await createCategory(restaurant.id, { name: "Food" });
  const mk = async (categoryId: string, name: string, priceCents: number) =>
    (await createMenuItem(restaurant.id, { categoryId, name, priceCents, taxRateBasisPoints: 0 } as never)).item;
  const espresso = await mk(coffee.id, "Espresso", 10000);
  const sandwich = await mk(food.id, "Sandwich", 20000);
  const unsold = await mk(food.id, "Soup", 15000);
  return { user, restaurant, branch, t1, t2, espresso, sandwich, unsold };
}

type S = Awaited<ReturnType<typeof seed>>;

async function order(
  s: S,
  opts: {
    table?: "t1" | "t2";
    item?: "espresso" | "sandwich";
    qty?: number;
    phone?: string;
    coupon?: string;
  } = {}
) {
  const t = opts.table === "t2" ? s.t2 : s.t1;
  const item = opts.item === "sandwich" ? s.sandwich : s.espresso;
  return placeOrder(s.restaurant.slug, {
    tableToken: t.activeToken!.token,
    items: [{ menuItemId: item.id, addonIds: [], quantity: opts.qty ?? 1 }],
    customerPhone: opts.phone,
    customerName: opts.phone ? "Regular" : undefined,
    couponCode: opts.coupon,
  });
}

async function patchOrder(s: S, id: string, set: Partial<typeof orders.$inferInsert>) {
  await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
    tx.update(orders).set(set).where(eq(orders.id, id))
  );
}

const wide = () => resolveRange("last30", "Asia/Kolkata");

describe("customers", () => {
  beforeEach(resetDatabase);

  it("creates one customer per normalised phone and links repeat orders", async () => {
    const s = await seed();
    const a = await order(s, { phone: "+91 98765-43210" });
    const b = await order(s, { phone: "+919876543210", qty: 2 });
    const list = await listCustomers(s.restaurant.id);
    expect(list).toHaveLength(1);
    const c = first(list);
    expect(c.orderCount).toBe(2);
    expect(c.totalSpentCents).toBe(10000 + 20000);
    expect(c.isRepeat).toBe(true);
    expect(c.avgOrderCents).toBe(15000);
    const detail = await getCustomerDetail(s.restaurant.id, c.id);
    expect(detail.orders.map((o) => o.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("anonymous or junk-phone guests create no customer", async () => {
    const s = await seed();
    await order(s);
    await order(s, { phone: "12" }); // too short to be a phone
    expect(await listCustomers(s.restaurant.id)).toHaveLength(0);
  });

  it("cancelled orders don't count towards spend or order count", async () => {
    const s = await seed();
    await order(s, { phone: "9876543210" });
    const o2 = await order(s, { phone: "9876543210" });
    await patchOrder(s, o2.id, { status: "CANCELLED" });
    const c = first(await listCustomers(s.restaurant.id));
    expect(c.orderCount).toBe(1);
    expect(c.totalSpentCents).toBe(10000);
    expect(c.isRepeat).toBe(false);
  });

  it("is tenant-isolated, including by RLS and by id", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await order(a, { phone: "9876543210" });
    await order(b, { phone: "9876543210" }); // same person, other restaurant

    expect(await listCustomers(a.restaurant.id)).toHaveLength(1);
    expect(await listCustomers(b.restaurant.id)).toHaveLength(1);
    const aId = first(await listCustomers(a.restaurant.id)).id;
    await expect(getCustomerDetail(b.restaurant.id, aId)).rejects.toBeInstanceOf(CustomerNotFoundError);

    const seenByB = await withRlsContext({ restaurantId: b.restaurant.id }, (tx) =>
      tx.select().from(customers)
    );
    expect(seenByB).toHaveLength(1);
    expect(first(seenByB).restaurantId).toBe(b.restaurant.id);
  });

  it("search filters by phone or name", async () => {
    const s = await seed();
    await order(s, { phone: "9876543210" });
    await order(s, { phone: "9123456780" });
    expect(await listCustomers(s.restaurant.id, { search: "9123" })).toHaveLength(1);
    expect(await listCustomers(s.restaurant.id, { search: "Regular" })).toHaveLength(2);
    expect(await listCustomers(s.restaurant.id, { search: "%" })).toHaveLength(2); // wildcard stripped, matches all
  });
});

describe("analytics", () => {
  beforeEach(resetDatabase);

  it("reads the timezone from the restaurant's first branch", async () => {
    const s = await seed();
    expect(await getRestaurantTimezone(s.restaurant.id)).toBe("Asia/Kolkata");
  });

  it("an empty restaurant yields zeros, not errors", async () => {
    const s = await seed();
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.summary).toMatchObject({ revenueCents: 0, orderCount: 0, avgOrderValueCents: 0 });
    expect(r.topItems).toEqual([]);
    expect(r.customers.repeatRate).toBeNull();
    expect(r.peakHours).toHaveLength(24);
    expect(r.daily).toHaveLength(30);
  });

  it("computes revenue, AOV and excludes cancelled/refunded", async () => {
    const s = await seed();
    await order(s, { item: "espresso", qty: 1 }); // 10000
    await order(s, { item: "sandwich", qty: 2 }); // 40000
    const dead = await order(s, { item: "sandwich" });
    await patchOrder(s, dead.id, { status: "CANCELLED" });
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.summary.orderCount).toBe(2);
    expect(r.summary.revenueCents).toBe(50000);
    expect(r.summary.avgOrderValueCents).toBe(25000);
    expect(r.summary.cancelledOrRefundedCount).toBe(1);
  });

  it("ranks top items, and lists never-sold items among the slowest", async () => {
    const s = await seed();
    await order(s, { item: "espresso", qty: 3 });
    await order(s, { item: "sandwich", qty: 1 });
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.topItems.map((i) => i.name)).toEqual(["Espresso", "Sandwich"]);
    expect(first(r.topItems)).toMatchObject({ quantity: 3, revenueCents: 30000 });
    // Soup was never ordered: it must show up, first, with zero sales.
    expect(first(r.worstItems)).toMatchObject({ name: "Soup", quantity: 0 });
  });

  it("splits revenue by category", async () => {
    const s = await seed();
    await order(s, { item: "espresso", qty: 1 });
    await order(s, { item: "sandwich", qty: 1 });
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.categoryRevenue).toEqual([
      { category: "Food", quantity: 1, revenueCents: 20000 },
      { category: "Coffee", quantity: 1, revenueCents: 10000 },
    ]);
  });

  it("reports coupon usage and the discount given", async () => {
    const s = await seed();
    await createCoupon(s.restaurant.id, {
      code: "TEN",
      discountType: "PERCENT",
      discountValue: 1000, // 10% in basis points
      scope: "RESTAURANT",
    } as never);
    await order(s, { item: "sandwich", coupon: "TEN" });
    await order(s, { item: "sandwich" });
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.coupons).toEqual([
      { code: "TEN", uses: 1, discountCents: 2000, revenueCents: 18000 },
    ]);
    expect(r.summary.discountCents).toBe(2000);
  });

  it("buckets peak hours and days in the restaurant's timezone", async () => {
    const s = await seed();
    const o = await order(s);
    // 2026-10-10 20:00 UTC == 01:30 on the 11th in Kolkata.
    await patchOrder(s, o.id, { placedAt: new Date("2026-10-10T20:00:00Z") });
    const range = resolveRange("custom", "Asia/Kolkata", { from: "2026-10-10", to: "2026-10-11" });
    const r = await getAnalytics(s.restaurant.id, range);
    expect(r.peakHours.find((h) => h.hour === 1)?.orderCount).toBe(1);
    expect(r.peakHours.find((h) => h.hour === 20)?.orderCount).toBe(0);
    expect(r.daily.find((d) => d.date === "2026-10-11")?.orderCount).toBe(1);
    expect(r.daily.find((d) => d.date === "2026-10-10")?.orderCount).toBe(0);
  });

  it("date filters are half-open: an order exactly at the end is excluded", async () => {
    const s = await seed();
    const inside = await order(s);
    const boundary = await order(s);
    await patchOrder(s, inside.id, { placedAt: new Date("2026-10-10T10:00:00Z") });
    await patchOrder(s, boundary.id, { placedAt: new Date("2026-10-10T18:30:00Z") }); // = local midnight 11th
    const r = await getAnalytics(
      s.restaurant.id,
      resolveRange("custom", "Asia/Kolkata", { from: "2026-10-10", to: "2026-10-10" })
    );
    expect(r.summary.orderCount).toBe(1);
  });

  it("ranks tables by revenue and includes idle ones", async () => {
    const s = await seed();
    await order(s, { table: "t2", item: "sandwich" });
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.tables.map((t) => [t.name, t.orderCount])).toEqual([["T2", 1], ["T1", 0]]);
  });

  it("repeat rate counts a customer as repeat using all-time history", async () => {
    const s = await seed();
    const old = await order(s, { phone: "9876543210" });
    // Back-dating also needs a distinct order number: numbering counts
    // "today's" orders, and real orders are never moved in time.
    await patchOrder(s, old.id, {
      placedAt: new Date("2026-01-01T10:00:00Z"),
      orderNumber: "900",
    }); // long ago
    await order(s, { phone: "9876543210" }); // today: 2nd ever order
    await order(s, { phone: "9123456780" }); // brand-new customer
    await order(s); // anonymous
    const r = await getAnalytics(s.restaurant.id, wide());
    expect(r.customers).toMatchObject({
      uniqueCustomers: 2,
      repeatCustomers: 1,
      repeatRate: 0.5,
      anonymousOrders: 1,
    });
  });

  it("never leaks another tenant's numbers", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await order(a, { item: "sandwich", qty: 5, phone: "9876543210" });
    const rb = await getAnalytics(b.restaurant.id, wide());
    expect(rb.summary.revenueCents).toBe(0);
    expect(rb.topItems).toEqual([]);
    expect(rb.coupons).toEqual([]);
    expect(rb.customers.uniqueCustomers).toBe(0);
  });
});
