import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import { placeOrder, countCouponRedemptions, CouponUsageLimitReachedError } from "@/lib/orders/service";
import { createCoupon } from "@/lib/coupons/service";
import { withRlsContext } from "@/db/client";
import { orders } from "@/db/schema";

async function seed() {
  const { restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: "asha@hardening.test",
    password: "SuperSecret123!",
    restaurantName: "Hardening Cafe",
  });
  const t = await createTable(restaurant.id, { branchId: branch.id, name: "T1" });
  const cat = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: cat.id,
    name: "Espresso",
    priceCents: 10000,
    taxRateBasisPoints: 0,
  } as never);
  return { restaurant, token: t.activeToken!.token, item };
}

describe("concurrent checkout", () => {
  beforeEach(resetDatabase);

  it("many guests ordering at the same instant all succeed with unique order numbers", async () => {
    const s = await seed();
    const N = 15;
    const results = await Promise.allSettled(
      Array.from({ length: N }, () =>
        placeOrder(s.restaurant.slug, {
          tableToken: s.token,
          items: [{ menuItemId: s.item.id, addonIds: [], quantity: 1 }],
        })
      )
    );

    const failed = results.filter((r) => r.status === "rejected");
    expect(failed.map((f) => (f as PromiseRejectedResult).reason?.message)).toEqual([]);

    const rows = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select({ n: orders.orderNumber }).from(orders)
    );
    expect(rows).toHaveLength(N);
    expect(new Set(rows.map((r) => r.n)).size).toBe(N);
  });
});

describe("coupon usage limit under concurrency", () => {
  beforeEach(resetDatabase);

  it("a limit of 1 is never exceeded by simultaneous checkouts", async () => {
    const s = await seed();
    const coupon = await createCoupon(s.restaurant.id, {
      code: "ONCE",
      discountType: "PERCENT",
      discountValue: 1000,
      scope: "RESTAURANT",
      usageLimit: 1,
    } as never);

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        placeOrder(s.restaurant.slug, {
          tableToken: s.token,
          items: [{ menuItemId: s.item.id, addonIds: [], quantity: 1 }],
          couponCode: "ONCE",
        })
      )
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const limited = results.filter(
      (r) => r.status === "rejected" && r.reason instanceof CouponUsageLimitReachedError
    );
    expect(ok).toHaveLength(1);
    expect(limited).toHaveLength(7);
    expect(await countCouponRedemptions(s.restaurant.id, coupon.id)).toBe(1);
  });
});
