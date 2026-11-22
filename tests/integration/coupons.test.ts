import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import {
  createCoupon,
  updateCoupon,
  deleteCoupon,
  getCouponById,
  listCoupons,
  findApplicableCouponByCode,
  evaluateCoupon,
  CouponCodeConflictError,
  CouponNotFoundError,
  InvalidCouponScopeError,
} from "@/lib/coupons/service";

describe("coupon admin CRUD", () => {
  beforeEach(resetDatabase);

  async function seedRestaurant() {
    const { restaurant, branch } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    const category = await createCategory(restaurant.id, { name: "Coffee" });
    const { item } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Cappuccino",
      priceCents: 18000,
    });
    return { restaurant, branch, category, item };
  }

  it("creates a restaurant-wide percent coupon, normalizing the code to uppercase", async () => {
    const { restaurant } = await seedRestaurant();
    const coupon = await createCoupon(restaurant.id, {
      code: "save10",
      discountType: "PERCENT",
      discountValue: 1000, // 10.00%
    });

    expect(coupon.code).toBe("SAVE10");
    expect(coupon.scope).toBe("RESTAURANT");
    expect(coupon.scopeId).toBeNull();
    expect(coupon.isActive).toBe(true);
  });

  it("rejects a duplicate code within the same restaurant, case-insensitively", async () => {
    const { restaurant } = await seedRestaurant();
    await createCoupon(restaurant.id, {
      code: "SAVE10",
      discountType: "PERCENT",
      discountValue: 1000,
    });

    await expect(
      createCoupon(restaurant.id, {
        code: "save10",
        discountType: "FIXED",
        discountValue: 5000,
      })
    ).rejects.toBeInstanceOf(CouponCodeConflictError);
  });

  it("allows the same code across two different restaurants", async () => {
    const { restaurant: restaurantA } = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });

    await createCoupon(restaurantA.id, {
      code: "SAVE10",
      discountType: "PERCENT",
      discountValue: 1000,
    });

    await expect(
      createCoupon(restaurantB.id, {
        code: "SAVE10",
        discountType: "PERCENT",
        discountValue: 500,
      })
    ).resolves.toMatchObject({ code: "SAVE10" });
  });

  it("rejects a scopeId that doesn't belong to this restaurant", async () => {
    const { restaurant } = await seedRestaurant();
    const { category: categoryB } = await (async () => {
      const { restaurant: restaurantB } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      const category = await createCategory(restaurantB.id, { name: "Desserts" });
      return { category };
    })();

    await expect(
      createCoupon(restaurant.id, {
        code: "CATSALE",
        discountType: "PERCENT",
        discountValue: 1000,
        scope: "CATEGORY",
        scopeId: categoryB.id,
      })
    ).rejects.toBeInstanceOf(InvalidCouponScopeError);
  });

  it("accepts a valid category-scoped coupon", async () => {
    const { restaurant, category } = await seedRestaurant();
    const coupon = await createCoupon(restaurant.id, {
      code: "COFFEE20",
      discountType: "PERCENT",
      discountValue: 2000,
      scope: "CATEGORY",
      scopeId: category.id,
    });
    expect(coupon.scope).toBe("CATEGORY");
    expect(coupon.scopeId).toBe(category.id);
  });

  it("updates a coupon and re-validates scope when scope/scopeId change", async () => {
    const { restaurant, category, item } = await seedRestaurant();
    const coupon = await createCoupon(restaurant.id, {
      code: "COFFEE20",
      discountType: "PERCENT",
      discountValue: 2000,
      scope: "CATEGORY",
      scopeId: category.id,
    });

    const updated = await updateCoupon(restaurant.id, coupon.id, {
      scope: "ITEM",
      scopeId: item.id,
    });
    expect(updated.scope).toBe("ITEM");
    expect(updated.scopeId).toBe(item.id);

    await expect(
      updateCoupon(restaurant.id, coupon.id, {
        scope: "ITEM",
        scopeId: "not-a-real-item",
      })
    ).rejects.toBeInstanceOf(InvalidCouponScopeError);
  });

  it("clears scopeId when switching a coupon back to RESTAURANT scope", async () => {
    const { restaurant, category } = await seedRestaurant();
    const coupon = await createCoupon(restaurant.id, {
      code: "COFFEE20",
      discountType: "PERCENT",
      discountValue: 2000,
      scope: "CATEGORY",
      scopeId: category.id,
    });

    const updated = await updateCoupon(restaurant.id, coupon.id, { scope: "RESTAURANT" });
    expect(updated.scope).toBe("RESTAURANT");
    expect(updated.scopeId).toBeNull();
  });

  it("deletes a coupon", async () => {
    const { restaurant } = await seedRestaurant();
    const coupon = await createCoupon(restaurant.id, {
      code: "SAVE10",
      discountType: "PERCENT",
      discountValue: 1000,
    });

    await deleteCoupon(restaurant.id, coupon.id);
    await expect(getCouponById(restaurant.id, coupon.id)).rejects.toBeInstanceOf(
      CouponNotFoundError
    );
  });

  it("lists only this restaurant's coupons", async () => {
    const { restaurant: restaurantA } = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    await createCoupon(restaurantA.id, {
      code: "A10",
      discountType: "PERCENT",
      discountValue: 1000,
    });
    await createCoupon(restaurantB.id, {
      code: "B10",
      discountType: "PERCENT",
      discountValue: 1000,
    });

    const listA = await listCoupons(restaurantA.id);
    expect(listA).toHaveLength(1);
    expect(listA[0]?.code).toBe("A10");
  });

  it("findApplicableCouponByCode is case-insensitive and excludes inactive/expired coupons", async () => {
    const { restaurant } = await seedRestaurant();
    const active = await createCoupon(restaurant.id, {
      code: "ACTIVE10",
      discountType: "PERCENT",
      discountValue: 1000,
    });
    const inactive = await createCoupon(restaurant.id, {
      code: "OFF10",
      discountType: "PERCENT",
      discountValue: 1000,
    });
    await updateCoupon(restaurant.id, inactive.id, { isActive: false });
    const expired = await createCoupon(restaurant.id, {
      code: "EXPIRED10",
      discountType: "PERCENT",
      discountValue: 1000,
      endsAt: new Date(Date.now() - 1000 * 60 * 60),
    });

    await expect(findApplicableCouponByCode(restaurant.id, "active10")).resolves.toMatchObject({
      id: active.id,
    });
    await expect(findApplicableCouponByCode(restaurant.id, "OFF10")).resolves.toBeNull();
    await expect(findApplicableCouponByCode(restaurant.id, "EXPIRED10")).resolves.toBeNull();
    await expect(findApplicableCouponByCode(restaurant.id, "NOSUCHCODE")).resolves.toBeNull();
  });
});

describe("coupon discount evaluation", () => {
  const baseCoupon = {
    id: "coupon_1",
    restaurantId: "restaurant_1",
    code: "TEST",
    description: null,
    scopeId: null,
    usageLimit: null,
    startsAt: null,
    endsAt: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const lines = [
    { menuItemId: "item_coffee", categoryId: "cat_drinks", lineSubtotalCents: 18000 },
    { menuItemId: "item_cake", categoryId: "cat_desserts", lineSubtotalCents: 15000 },
  ];
  const cartSubtotalCents = 33000;

  it("applies a percent discount across the whole cart, capped by maxDiscountCents", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "PERCENT" as const,
      discountValue: 5000, // 50%
      maxDiscountCents: 10000,
      minOrderAmountCents: null,
      scope: "RESTAURANT" as const,
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.eligible).toBe(true);
    // 50% of 33000 = 16500, capped at 10000
    expect(result.discountCents).toBe(10000);
  });

  it("applies a fixed discount, never exceeding the cart subtotal", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "FIXED" as const,
      discountValue: 999999,
      maxDiscountCents: null,
      minOrderAmountCents: null,
      scope: "RESTAURANT" as const,
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.discountCents).toBe(cartSubtotalCents);
  });

  it("rejects a coupon below its minimum order amount", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "PERCENT" as const,
      discountValue: 1000,
      maxDiscountCents: null,
      minOrderAmountCents: 50000,
      scope: "RESTAURANT" as const,
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.eligible).toBe(false);
    expect(result.discountCents).toBe(0);
  });

  it("only discounts the matching category for a CATEGORY-scoped coupon", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "PERCENT" as const,
      discountValue: 1000, // 10%
      maxDiscountCents: null,
      minOrderAmountCents: null,
      scope: "CATEGORY" as const,
      scopeId: "cat_desserts",
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.eligible).toBe(true);
    // 10% of the dessert line only (15000), not the whole cart
    expect(result.discountCents).toBe(1500);
  });

  it("is ineligible when an ITEM-scoped coupon's item isn't in the cart", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "PERCENT" as const,
      discountValue: 1000,
      maxDiscountCents: null,
      minOrderAmountCents: null,
      scope: "ITEM" as const,
      scopeId: "item_not_in_cart",
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.eligible).toBe(false);
  });

  it("is ineligible for a BRANCH-scoped coupon when the branch doesn't match", async () => {
    const coupon = {
      ...baseCoupon,
      discountType: "PERCENT" as const,
      discountValue: 1000,
      maxDiscountCents: null,
      minOrderAmountCents: null,
      scope: "BRANCH" as const,
      scopeId: "branch_other",
    };
    const result = evaluateCoupon(coupon, "branch_1", lines, cartSubtotalCents);
    expect(result.eligible).toBe(false);
  });
});
