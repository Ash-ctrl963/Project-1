import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem, updateMenuItem, deleteMenuItem } from "@/lib/menu/items";
import { createVariant } from "@/lib/menu/variants";
import { createAddon } from "@/lib/menu/addons";
import { createCoupon } from "@/lib/coupons/service";
import {
  placeOrder,
  listOrders,
  getOrderById,
  getOrderByTrackingToken,
  updateOrderStatus,
  countCouponRedemptions,
  OrderNotFoundError,
  CouponUsageLimitReachedError,
} from "@/lib/orders/service";
import {
  InvalidStatusTransitionError,
  StatusTransitionNotPermittedError,
} from "@/lib/orders/stateMachine";
import { withRlsContext } from "@/db/client";
import { orders, tables, orderItems } from "@/db/schema";

async function seedOrderableRestaurant(overrides?: { email?: string; name?: string }) {
  const { user, restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: overrides?.email ?? "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: overrides?.name ?? "Bistro One",
  });
  const { table, activeToken } = await createTable(restaurant.id, {
    branchId: branch.id,
    name: "T1",
  });
  const category = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: category.id,
    name: "Cappuccino",
    priceCents: 18000,
    taxRateBasisPoints: 500, // 5%
  } as never);
  const variant = await createVariant(restaurant.id, item.id, {
    name: "Large",
    priceCents: 22000,
  });
  const addon = await createAddon(restaurant.id, item.id, {
    name: "Extra shot",
    priceCents: 3000,
  });
  return {
    user,
    restaurant,
    branch,
    table,
    token: activeToken!.token,
    category,
    item,
    variant,
    addon,
  };
}

/** Status events are attributed to a real user row, so tests must use the
 * actual registered owner rather than a synthetic id -- the foreign key on
 * order_status_events.actor_user_id enforces that. */
function ownerActor(user: { id: string }) {
  return { userId: user.id, role: "RESTAURANT_OWNER" as const };
}

describe("placing an order", () => {
  beforeEach(resetDatabase);

  it("creates an order with server-computed totals", async () => {
    const s = await seedOrderableRestaurant();

    const order = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [
        { menuItemId: s.item.id, variantId: s.variant.id, addonIds: [s.addon.id], quantity: 2 },
      ],
    });

    // (22000 large + 3000 addon) * 2 = 50000; 5% tax = 2500
    expect(order.subtotalCents).toBe(50000);
    expect(order.taxCents).toBe(2500);
    expect(order.discountCents).toBe(0);
    expect(order.totalCents).toBe(52500);
    expect(order.status).toBe("PENDING");
    expect(order.orderNumber).toBe("001");
    // The guest's only credential for tracking; must not be guessable.
    expect(order.trackingToken.length).toBeGreaterThan(20);
  });

  it("numbers orders sequentially per restaurant, independently of other tenants", async () => {
    const a = await seedOrderableRestaurant();
    const b = await seedOrderableRestaurant({
      email: "owner-b@tenant-b.test",
      name: "Tenant B Diner",
    });

    const a1 = await placeOrder(a.restaurant.slug, {
      tableToken: a.token,
      items: [{ menuItemId: a.item.id, variantId: a.variant.id, addonIds: [], quantity: 1 }],
    });
    const a2 = await placeOrder(a.restaurant.slug, {
      tableToken: a.token,
      items: [{ menuItemId: a.item.id, variantId: a.variant.id, addonIds: [], quantity: 1 }],
    });
    const b1 = await placeOrder(b.restaurant.slug, {
      tableToken: b.token,
      items: [{ menuItemId: b.item.id, variantId: b.variant.id, addonIds: [], quantity: 1 }],
    });

    expect(a1.orderNumber).toBe("001");
    expect(a2.orderNumber).toBe("002");
    // Restaurant B starts its own sequence rather than continuing A's.
    expect(b1.orderNumber).toBe("001");
  });

  it("records optional guest contact details without requiring them", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
      customerName: "Ravi",
      customerPhone: "9876543210",
    });

    const { order } = await getOrderById(s.restaurant.id, placed.id);
    expect(order.customerName).toBe("Ravi");
    expect(order.customerPhone).toBe("9876543210");
    expect(order.customerEmail).toBeNull();
  });

  it("moves the table to ORDERED when an order is placed", async () => {
    const s = await seedOrderableRestaurant();
    await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
    });

    const [table] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(tables).where(eq(tables.id, s.table.id))
    );
    expect(table!.status).toBe("ORDERED");
  });

  it("writes an initial status event with no actor, since a guest placed it", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
    });

    const { events } = await getOrderById(s.restaurant.id, placed.id);
    expect(events).toHaveLength(1);
    expect(first(events).fromStatus).toBeNull();
    expect(first(events).toStatus).toBe("PENDING");
    expect(first(events).actorUserId).toBeNull();
  });

  it("rejects an order against a menu item that is sold out", async () => {
    const s = await seedOrderableRestaurant();
    await updateMenuItem(s.restaurant.id, s.item.id, { isAvailable: false });

    await expect(
      placeOrder(s.restaurant.slug, {
        tableToken: s.token,
        items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
      })
    ).rejects.toThrow();
  });
});

describe("order menu snapshotting", () => {
  beforeEach(resetDatabase);

  it("keeps the original name and price after the menu item is repriced", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [s.addon.id], quantity: 1 }],
    });

    // The restaurant puts the price up and renames the item afterwards.
    await updateMenuItem(s.restaurant.id, s.item.id, {
      name: "Cappuccino Grande",
      priceCents: 99000,
    });

    const { order, items } = await getOrderById(s.restaurant.id, placed.id);
    const line = first(items);
    expect(line.nameSnapshot).toBe("Cappuccino");
    expect(line.variantNameSnapshot).toBe("Large");
    expect(line.unitPriceCents).toBe(25000);
    expect(first(line.addons).nameSnapshot).toBe("Extra shot");
    expect(first(line.addons).priceCents).toBe(3000);
    // The historical total is untouched by the reprice.
    expect(order.totalCents).toBe(26250);
  });

  it("survives the menu item being deleted outright", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
    });

    // This is the scenario the no-foreign-key rule exists for: a hard
    // delete of the menu item must not cascade into order history.
    await deleteMenuItem(s.restaurant.id, s.item.id);

    const { items } = await getOrderById(s.restaurant.id, placed.id);
    expect(items).toHaveLength(1);
    expect(first(items).nameSnapshot).toBe("Cappuccino");
  });
});

describe("coupon redemption and usage limits", () => {
  beforeEach(resetDatabase);

  it("records a redemption and applies the discount to the order", async () => {
    const s = await seedOrderableRestaurant();
    const coupon = await createCoupon(s.restaurant.id, {
      code: "TENOFF",
      discountType: "PERCENT",
      discountValue: 1000, // basis points = 10%
      scope: "RESTAURANT",
    } as never);

    const order = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
      couponCode: "TENOFF",
    });

    expect(order.discountCents).toBe(2200); // 10% of 22000
    expect(await countCouponRedemptions(s.restaurant.id, coupon.id)).toBe(1);
  });

  it("enforces usageLimit — the Phase 4 deferral this phase resolves", async () => {
    const s = await seedOrderableRestaurant();
    await createCoupon(s.restaurant.id, {
      code: "ONCE",
      discountType: "FIXED",
      discountValue: 1000,
      scope: "RESTAURANT",
      usageLimit: 1,
    } as never);

    const line = { menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 };

    await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [line],
      couponCode: "ONCE",
    });

    await expect(
      placeOrder(s.restaurant.slug, { tableToken: s.token, items: [line], couponCode: "ONCE" })
    ).rejects.toBeInstanceOf(CouponUsageLimitReachedError);
  });

  it("leaves no order behind when the usage limit rejects a checkout", async () => {
    const s = await seedOrderableRestaurant();
    await createCoupon(s.restaurant.id, {
      code: "ONCE",
      discountType: "FIXED",
      discountValue: 1000,
      scope: "RESTAURANT",
      usageLimit: 1,
    } as never);
    const line = { menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 };

    await placeOrder(s.restaurant.slug, { tableToken: s.token, items: [line], couponCode: "ONCE" });
    await expect(
      placeOrder(s.restaurant.slug, { tableToken: s.token, items: [line], couponCode: "ONCE" })
    ).rejects.toThrow();

    // The whole checkout is one transaction: the rejected attempt must not
    // have left a partial order or orphan line items behind.
    const all = await listOrders(s.restaurant.id);
    expect(all).toHaveLength(1);
    const lines = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(orderItems)
    );
    expect(lines).toHaveLength(1);
  });
});

describe("order status transitions", () => {
  beforeEach(resetDatabase);

  async function seedPlacedOrder() {
    const s = await seedOrderableRestaurant();
    const order = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
    });
    return { ...s, order };
  }

  it("advances the order and appends an attributed status event", async () => {
    const s = await seedPlacedOrder();
    const updated = await updateOrderStatus(s.restaurant.id, s.order.id, "CONFIRMED", ownerActor(s.user));
    expect(updated.status).toBe("CONFIRMED");

    const { events } = await getOrderById(s.restaurant.id, s.order.id);
    expect(events).toHaveLength(2);
    const last = events[events.length - 1]!;
    expect(last.fromStatus).toBe("PENDING");
    expect(last.toStatus).toBe("CONFIRMED");
    expect(last.actorUserId).toBe(s.user.id);
  });

  it("rejects an illegal jump", async () => {
    const s = await seedPlacedOrder();
    await expect(
      updateOrderStatus(s.restaurant.id, s.order.id, "SERVED", ownerActor(s.user))
    ).rejects.toBeInstanceOf(InvalidStatusTransitionError);
  });

  it("rejects a legal transition attempted by a role that may not make it", async () => {
    const s = await seedPlacedOrder();
    await expect(
      updateOrderStatus(s.restaurant.id, s.order.id, "CANCELLED", {
        userId: "kitchen-user",
        role: "KITCHEN",
      })
    ).rejects.toBeInstanceOf(StatusTransitionNotPermittedError);
  });

  it("marks payment paid when an order is marked PAID", async () => {
    const s = await seedPlacedOrder();
    const updated = await updateOrderStatus(s.restaurant.id, s.order.id, "PAID", ownerActor(s.user));
    expect(updated.paymentStatus).toBe("PAID");
  });

  it("drives the table's status through the service and frees it at the end", async () => {
    const s = await seedPlacedOrder();

    await updateOrderStatus(s.restaurant.id, s.order.id, "CONFIRMED", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "PREPARING", ownerActor(s.user));

    let [table] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(tables).where(eq(tables.id, s.table.id))
    );
    expect(table!.status).toBe("PREPARING");

    await updateOrderStatus(s.restaurant.id, s.order.id, "READY", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "SERVED", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "COMPLETED", ownerActor(s.user));

    [table] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(tables).where(eq(tables.id, s.table.id))
    );
    expect(table!.status).toBe("AVAILABLE");
  });

  it("stamps completedAt only once completed", async () => {
    const s = await seedPlacedOrder();
    await updateOrderStatus(s.restaurant.id, s.order.id, "CONFIRMED", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "PREPARING", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "READY", ownerActor(s.user));
    await updateOrderStatus(s.restaurant.id, s.order.id, "SERVED", ownerActor(s.user));

    let { order } = await getOrderById(s.restaurant.id, s.order.id);
    expect(order.completedAt).toBeNull();

    await updateOrderStatus(s.restaurant.id, s.order.id, "COMPLETED", ownerActor(s.user));
    ({ order } = await getOrderById(s.restaurant.id, s.order.id));
    expect(order.completedAt).not.toBeNull();
  });
});

describe("guest order tracking", () => {
  beforeEach(resetDatabase);

  it("resolves an order from its tracking token, with its line items", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [s.addon.id], quantity: 1 }],
    });

    const { order, items } = await getOrderByTrackingToken(placed.trackingToken);
    expect(order.id).toBe(placed.id);
    expect(items).toHaveLength(1);
    expect(first(items).nameSnapshot).toBe("Cappuccino");
    expect(first(first(items).addons).nameSnapshot).toBe("Extra shot");
  });

  it("reflects a status change made by staff", async () => {
    const s = await seedOrderableRestaurant();
    const placed = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 }],
    });
    await updateOrderStatus(s.restaurant.id, placed.id, "CONFIRMED", ownerActor(s.user));

    const { order } = await getOrderByTrackingToken(placed.trackingToken);
    expect(order.status).toBe("CONFIRMED");
  });

  it("rejects an unknown tracking token", async () => {
    await expect(getOrderByTrackingToken("not-a-real-token-value-here")).rejects.toBeInstanceOf(
      OrderNotFoundError
    );
  });

  it("does not let one guest's token surface another guest's order", async () => {
    const s = await seedOrderableRestaurant();
    const line = { menuItemId: s.item.id, variantId: s.variant.id, addonIds: [], quantity: 1 };
    const first_ = await placeOrder(s.restaurant.slug, { tableToken: s.token, items: [line] });
    const second = await placeOrder(s.restaurant.slug, { tableToken: s.token, items: [line] });

    const tracked = await getOrderByTrackingToken(first_.trackingToken);
    expect(tracked.order.id).toBe(first_.id);
    expect(tracked.order.id).not.toBe(second.id);
  });
});

describe("order tenant isolation", () => {
  beforeEach(resetDatabase);

  it("never lists another restaurant's orders", async () => {
    const a = await seedOrderableRestaurant();
    const b = await seedOrderableRestaurant({
      email: "owner-b@tenant-b.test",
      name: "Tenant B Diner",
    });

    await placeOrder(a.restaurant.slug, {
      tableToken: a.token,
      items: [{ menuItemId: a.item.id, variantId: a.variant.id, addonIds: [], quantity: 1 }],
    });
    await placeOrder(b.restaurant.slug, {
      tableToken: b.token,
      items: [{ menuItemId: b.item.id, variantId: b.variant.id, addonIds: [], quantity: 1 }],
    });

    const forA = await listOrders(a.restaurant.id);
    expect(forA).toHaveLength(1);
    expect(first(forA).order.restaurantId).toBe(a.restaurant.id);
  });

  it("refuses to read or transition an order belonging to another restaurant", async () => {
    const a = await seedOrderableRestaurant();
    const b = await seedOrderableRestaurant({
      email: "owner-b@tenant-b.test",
      name: "Tenant B Diner",
    });
    const bOrder = await placeOrder(b.restaurant.slug, {
      tableToken: b.token,
      items: [{ menuItemId: b.item.id, variantId: b.variant.id, addonIds: [], quantity: 1 }],
    });

    await expect(getOrderById(a.restaurant.id, bOrder.id)).rejects.toBeInstanceOf(
      OrderNotFoundError
    );
    await expect(
      updateOrderStatus(a.restaurant.id, bOrder.id, "CONFIRMED", ownerActor(a.user))
    ).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it("database layer: RLS hides another tenant's orders even with no WHERE clause", async () => {
    const a = await seedOrderableRestaurant();
    const b = await seedOrderableRestaurant({
      email: "owner-b@tenant-b.test",
      name: "Tenant B Diner",
    });
    await placeOrder(a.restaurant.slug, {
      tableToken: a.token,
      items: [{ menuItemId: a.item.id, variantId: a.variant.id, addonIds: [], quantity: 1 }],
    });
    await placeOrder(b.restaurant.slug, {
      tableToken: b.token,
      items: [{ menuItemId: b.item.id, variantId: b.variant.id, addonIds: [], quantity: 1 }],
    });

    const visible = await withRlsContext({ restaurantId: a.restaurant.id }, (tx) =>
      tx.select().from(orders)
    );
    expect(visible).toHaveLength(1);
    expect(first(visible).restaurantId).toBe(a.restaurant.id);
  });
});
