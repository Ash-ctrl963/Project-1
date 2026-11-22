import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable, updateTable, rotateTableToken } from "@/lib/tables/service";
import { createCategory, updateCategory } from "@/lib/menu/categories";
import { createMenuItem, updateMenuItem } from "@/lib/menu/items";
import { createVariant } from "@/lib/menu/variants";
import { createAddon } from "@/lib/menu/addons";
import { createCoupon } from "@/lib/coupons/service";
import { resolveTableByToken, InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { getPublicMenu } from "@/lib/guest/menu";
import {
  priceCart,
  MenuItemUnavailableError,
  VariantRequiredError,
  InvalidSelectionError,
} from "@/lib/guest/cart";
import { withRlsContext, db } from "@/db/client";
import { restaurants, tableTokens } from "@/db/schema";

async function seedOrderableRestaurant() {
  const { restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: "Bistro One",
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
  return { restaurant, branch, table, token: activeToken!.token, category, item, variant, addon };
}

describe("guest table resolution", () => {
  beforeEach(resetDatabase);

  it("resolves a valid slug + token to restaurant/branch/table", async () => {
    const { restaurant, branch, table, token } = await seedOrderableRestaurant();
    const resolved = await resolveTableByToken(restaurant.slug, token);
    expect(resolved.restaurant.id).toBe(restaurant.id);
    expect(resolved.branch.id).toBe(branch.id);
    expect(resolved.table.id).toBe(table.id);
  });

  it("rejects an unknown token", async () => {
    const { restaurant } = await seedOrderableRestaurant();
    await expect(
      resolveTableByToken(restaurant.slug, "not-a-real-token")
    ).rejects.toBeInstanceOf(InvalidOrderingLinkError);
  });

  it("rejects a token that belongs to a different restaurant's slug", async () => {
    const { token } = await seedOrderableRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    await expect(resolveTableByToken(restaurantB.slug, token)).rejects.toBeInstanceOf(
      InvalidOrderingLinkError
    );
  });

  it("rejects a revoked token after rotation", async () => {
    const { restaurant, table, token } = await seedOrderableRestaurant();
    await rotateTableToken(restaurant.id, table.id);
    await expect(resolveTableByToken(restaurant.slug, token)).rejects.toBeInstanceOf(
      InvalidOrderingLinkError
    );
  });

  it("rejects a token for a deactivated table", async () => {
    const { restaurant, table, token } = await seedOrderableRestaurant();
    await updateTable(restaurant.id, table.id, { isActive: false } as never);
    await expect(resolveTableByToken(restaurant.slug, token)).rejects.toBeInstanceOf(
      InvalidOrderingLinkError
    );
  });

  it("rejects a token for a deactivated restaurant", async () => {
    const { restaurant, token } = await seedOrderableRestaurant();
    await db.update(restaurants).set({ isActive: false }).where(eq(restaurants.id, restaurant.id));
    await expect(resolveTableByToken(restaurant.slug, token)).rejects.toBeInstanceOf(
      InvalidOrderingLinkError
    );
  });
});

describe("table-token lookup RLS carve-out", () => {
  beforeEach(resetDatabase);

  it("a session-local lookup token surfaces only the one matching row, never a listing of any tenant's tokens", async () => {
    const { token: tokenA } = await seedOrderableRestaurant();
    await seedOrderableRestaurantB();

    // A query with NO restaurantId and NO WHERE clause on token -- if the
    // carve-out were broader than intended, this would leak every
    // restaurant's tokens. It must return exactly the one row matching
    // app.lookup_token.
    const rows = await withRlsContext({ lookupToken: tokenA }, (tx) =>
      tx.select().from(tableTokens)
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token).toBe(tokenA);

    async function seedOrderableRestaurantB() {
      const { restaurant, branch } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      await createTable(restaurant.id, { branchId: branch.id, name: "T1" });
    }
  });

  it("an empty/no lookup token surfaces nothing via the carve-out", async () => {
    await seedOrderableRestaurant();
    const rows = await withRlsContext({}, (tx) => tx.select().from(tableTokens));
    expect(rows).toHaveLength(0);
  });
});

describe("public menu", () => {
  beforeEach(resetDatabase);

  it("only includes active categories/items, and active variants/add-ons within them", async () => {
    const { restaurant, category, item } = await seedOrderableRestaurant();
    const hiddenCategory = await createCategory(restaurant.id, { name: "Staff Only" });
    await createMenuItem(restaurant.id, {
      categoryId: hiddenCategory.id,
      name: "Secret Item",
      priceCents: 100,
    });
    await updateCategory(restaurant.id, hiddenCategory.id, { isActive: false } as never);

    const menu = await getPublicMenu(restaurant.id);
    expect(menu).toHaveLength(1);
    expect(menu[0]?.category.id).toBe(category.id);
    expect(menu[0]?.items).toHaveLength(1);
    expect(menu[0]?.items[0]?.item.id).toBe(item.id);
    expect(menu[0]?.items[0]?.variants).toHaveLength(1);
    expect(menu[0]?.items[0]?.addons).toHaveLength(1);
  });

  it("still shows a sold-out item (isAvailable false), just not an isActive:false one", async () => {
    const { restaurant, item, category } = await seedOrderableRestaurant();
    await updateMenuItem(restaurant.id, item.id, { isAvailable: false } as never);

    const menu = await getPublicMenu(restaurant.id);
    const found = menu.find((c) => c.category.id === category.id);
    expect(found?.items[0]?.item.isAvailable).toBe(false);
  });

  it("drops a category entirely once it has no active items left", async () => {
    const { restaurant, category, item } = await seedOrderableRestaurant();
    await updateMenuItem(restaurant.id, item.id, { isActive: false } as never);

    const menu = await getPublicMenu(restaurant.id);
    expect(menu.find((c) => c.category.id === category.id)).toBeUndefined();
  });
});

describe("guest cart pricing", () => {
  beforeEach(resetDatabase);

  it("prices a line with a variant and an add-on, computing tax from the item's rate", async () => {
    const { restaurant, token, item, variant, addon } = await seedOrderableRestaurant();

    const priced = await priceCart(restaurant.slug, {
      tableToken: token,
      items: [
        {
          menuItemId: item.id,
          variantId: variant.id,
          addonIds: [addon.id],
          quantity: 2,
        },
      ],
    });

    // unit = variant(22000) + addon(3000) = 25000; x2 = 50000
    expect(priced.subtotalCents).toBe(50000);
    // 5% tax on 50000 = 2500
    expect(priced.taxCents).toBe(2500);
    expect(priced.discountCents).toBe(0);
    expect(priced.totalCents).toBe(52500);
    expect(priced.lines[0]?.variantName).toBe("Large");
    expect(priced.lines[0]?.addonNames).toEqual(["Extra shot"]);
  });

  it("re-validates the table token on every pricing call", async () => {
    const { restaurant, table, token, item } = await seedOrderableRestaurant();
    await rotateTableToken(restaurant.id, table.id);

    await expect(
      priceCart(restaurant.slug, {
        tableToken: token,
        items: [{ menuItemId: item.id, quantity: 1 }],
      })
    ).rejects.toBeInstanceOf(InvalidOrderingLinkError);
  });

  it("rejects a sold-out item", async () => {
    const { restaurant, token, item } = await seedOrderableRestaurant();
    await updateMenuItem(restaurant.id, item.id, { isAvailable: false } as never);

    await expect(
      priceCart(restaurant.slug, {
        tableToken: token,
        items: [{ menuItemId: item.id, quantity: 1 }],
      })
    ).rejects.toBeInstanceOf(MenuItemUnavailableError);
  });

  it("requires a variant when the item has one", async () => {
    const { restaurant, token, item } = await seedOrderableRestaurant();

    await expect(
      priceCart(restaurant.slug, {
        tableToken: token,
        items: [{ menuItemId: item.id, quantity: 1 }],
      })
    ).rejects.toBeInstanceOf(VariantRequiredError);
  });

  it("rejects an add-on that doesn't belong to the selected item", async () => {
    const { restaurant, token, item, category } = await seedOrderableRestaurant();
    const { item: otherItem } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Tea",
      priceCents: 10000,
    });
    const foreignAddon = await createAddon(restaurant.id, otherItem.id, {
      name: "Lemon",
      priceCents: 1000,
    });
    const variant = (await import("@/lib/menu/variants")).createVariant;
    void variant; // not needed further; item already has its own variant from seed

    await expect(
      priceCart(restaurant.slug, {
        tableToken: token,
        items: [
          {
            menuItemId: item.id,
            variantId: (await getFirstVariantId()),
            addonIds: [foreignAddon.id],
            quantity: 1,
          },
        ],
      })
    ).rejects.toBeInstanceOf(InvalidSelectionError);

    async function getFirstVariantId() {
      const menu = await getPublicMenu(restaurant.id);
      const found = menu.flatMap((c) => c.items).find((i) => i.item.id === item.id);
      return found!.variants[0]!.id;
    }
  });

  it("applies an eligible coupon and reports an ineligible one without failing the request", async () => {
    const { restaurant, branch, token, item, variant } = await seedOrderableRestaurant();
    await createCoupon(restaurant.id, {
      code: "SAVE10",
      discountType: "PERCENT",
      discountValue: 1000, // 10%
    } as never);
    await createCoupon(restaurant.id, {
      code: "BIGORDER",
      discountType: "FIXED",
      discountValue: 100000,
      minOrderAmountCents: 999999,
    } as never);
    void branch;

    const withGoodCoupon = await priceCart(restaurant.slug, {
      tableToken: token,
      items: [{ menuItemId: item.id, variantId: variant.id, quantity: 1 }],
      couponCode: "save10",
    });
    expect(withGoodCoupon.coupon?.code).toBe("SAVE10");
    expect(withGoodCoupon.discountCents).toBeGreaterThan(0);
    expect(withGoodCoupon.couponError).toBeNull();

    const withIneligibleCoupon = await priceCart(restaurant.slug, {
      tableToken: token,
      items: [{ menuItemId: item.id, variantId: variant.id, quantity: 1 }],
      couponCode: "BIGORDER",
    });
    expect(withIneligibleCoupon.coupon).toBeNull();
    expect(withIneligibleCoupon.discountCents).toBe(0);
    expect(withIneligibleCoupon.couponError).toBeTruthy();
  });

  it("rejects an unknown coupon code with a couponError rather than throwing", async () => {
    const { restaurant, token, item, variant } = await seedOrderableRestaurant();
    const priced = await priceCart(restaurant.slug, {
      tableToken: token,
      items: [{ menuItemId: item.id, variantId: variant.id, quantity: 1 }],
      couponCode: "NOPE",
    });
    expect(priced.coupon).toBeNull();
    expect(priced.couponError).toBeTruthy();
  });
});
