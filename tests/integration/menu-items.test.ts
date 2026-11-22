import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createCategory } from "@/lib/menu/categories";
import {
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  getMenuItemById,
  listMenuItems,
  MenuItemNameConflictError,
  MenuItemNotFoundError,
  CategoryNotInRestaurantError,
} from "@/lib/menu/items";
import {
  createVariant,
  updateVariant,
  deleteVariant,
  VariantNameConflictError,
  MenuItemNotInRestaurantError as VariantMenuItemNotInRestaurantError,
} from "@/lib/menu/variants";
import { createAddon, updateAddon, deleteAddon, AddonNameConflictError } from "@/lib/menu/addons";
import { withRlsContext } from "@/db/client";
import { menuItems } from "@/db/schema";

describe("menu item management", () => {
  beforeEach(resetDatabase);

  async function seedRestaurantWithCategory() {
    const { restaurant } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    const category = await createCategory(restaurant.id, { name: "Coffee" });
    return { restaurant, category };
  }

  it("creates a menu item with sensible defaults", async () => {
    const { restaurant, category } = await seedRestaurantWithCategory();
    const { item } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Cappuccino",
      priceCents: 18000,
    });

    expect(item.priceCents).toBe(18000);
    expect(item.isAvailable).toBe(true);
    expect(item.isActive).toBe(true);
    expect(item.isVegetarian).toBe(false);
    expect(item.dietaryTags).toEqual([]);
  });

  it("rejects a menu item pointing at a category from another restaurant", async () => {
    const { restaurant: restaurantA } = await seedRestaurantWithCategory();
    const { category: categoryB } = await seedRestaurantWithCategoryB();

    await expect(
      createMenuItem(restaurantA.id, { categoryId: categoryB.id, name: "Cappuccino", priceCents: 18000 })
    ).rejects.toBeInstanceOf(CategoryNotInRestaurantError);

    async function seedRestaurantWithCategoryB() {
      const { restaurant } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      const category = await createCategory(restaurant.id, { name: "Coffee" });
      return { restaurant, category };
    }
  });

  it("rejects a duplicate item name within the same restaurant, even across categories", async () => {
    const { restaurant, category } = await seedRestaurantWithCategory();
    const dessert = await createCategory(restaurant.id, { name: "Desserts" });
    await createMenuItem(restaurant.id, { categoryId: category.id, name: "Special", priceCents: 100 });

    await expect(
      createMenuItem(restaurant.id, { categoryId: dessert.id, name: "Special", priceCents: 200 })
    ).rejects.toBeInstanceOf(MenuItemNameConflictError);
  });

  it("updates price, availability, and moves an item to a different category", async () => {
    const { restaurant, category } = await seedRestaurantWithCategory();
    const dessert = await createCategory(restaurant.id, { name: "Desserts" });
    const { item } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Cappuccino",
      priceCents: 18000,
    });

    const result = await updateMenuItem(restaurant.id, item.id, {
      priceCents: 19900,
      isAvailable: false,
      categoryId: dessert.id,
    });
    expect(result.item.priceCents).toBe(19900);
    expect(result.item.isAvailable).toBe(false);
    expect(result.item.categoryId).toBe(dessert.id);
  });

  it("hard-deletes a menu item along with its variants and add-ons", async () => {
    const { restaurant, category } = await seedRestaurantWithCategory();
    const { item } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Cappuccino",
      priceCents: 18000,
    });
    await createVariant(restaurant.id, item.id, { name: "Large", priceCents: 22000 });
    await createAddon(restaurant.id, item.id, { name: "Extra shot", priceCents: 3000 });

    await deleteMenuItem(restaurant.id, item.id);

    await expect(getMenuItemById(restaurant.id, item.id)).rejects.toBeInstanceOf(
      MenuItemNotFoundError
    );
    // Cascade actually ran at the DB level, not just hidden from the app.
    const remaining = await withRlsContext({ restaurantId: restaurant.id, bypassRls: true }, (tx) =>
      tx.select().from(menuItems)
    );
    expect(remaining).toHaveLength(0);
  });

  it("listMenuItems filters by category and includes attached variants/add-ons", async () => {
    const { restaurant, category } = await seedRestaurantWithCategory();
    const dessert = await createCategory(restaurant.id, { name: "Desserts" });
    const { item: coffee } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Cappuccino",
      priceCents: 18000,
    });
    await createMenuItem(restaurant.id, { categoryId: dessert.id, name: "Brownie", priceCents: 15000 });
    await createVariant(restaurant.id, coffee.id, { name: "Large", priceCents: 22000 });
    await createAddon(restaurant.id, coffee.id, { name: "Extra shot", priceCents: 3000 });

    const coffeeOnly = await listMenuItems(restaurant.id, category.id);
    expect(coffeeOnly).toHaveLength(1);
    expect(first(coffeeOnly).variants).toHaveLength(1);
    expect(first(coffeeOnly).addons).toHaveLength(1);

    const all = await listMenuItems(restaurant.id);
    expect(all).toHaveLength(2);
  });
});

describe("menu item variants", () => {
  beforeEach(resetDatabase);

  async function seedItem() {
    const { restaurant } = await registerRestaurantOwner({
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
    return { restaurant, item };
  }

  it("exactly one variant stays marked default within a group", async () => {
    const { restaurant, item } = await seedItem();
    const small = await createVariant(restaurant.id, item.id, {
      name: "Small",
      priceCents: 15000,
      isDefault: true,
    });
    const large = await createVariant(restaurant.id, item.id, {
      name: "Large",
      priceCents: 22000,
      isDefault: true,
    });

    const reloaded = await getReloaded();
    expect(reloaded.variants.find((v) => v.id === small.id)?.isDefault).toBe(false);
    expect(reloaded.variants.find((v) => v.id === large.id)?.isDefault).toBe(true);

    async function getReloaded() {
      const { getMenuItemById } = await import("@/lib/menu/items");
      return getMenuItemById(restaurant.id, item.id);
    }
  });

  it("rejects a duplicate variant name on the same item but allows it on a different item", async () => {
    const { restaurant, item } = await seedItem();
    await createVariant(restaurant.id, item.id, { name: "Small", priceCents: 15000 });
    await expect(
      createVariant(restaurant.id, item.id, { name: "Small", priceCents: 16000 })
    ).rejects.toBeInstanceOf(VariantNameConflictError);

    const category = await createCategory(restaurant.id, { name: "Desserts" });
    const { item: otherItem } = await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Brownie",
      priceCents: 15000,
    });
    await expect(
      createVariant(restaurant.id, otherItem.id, { name: "Small", priceCents: 5000 })
    ).resolves.toBeDefined();
  });

  it("rejects creating a variant on an item from another restaurant", async () => {
    const { restaurant: restaurantA } = await registerRestaurantOwner({
      fullName: "Owner A",
      email: "owner-a@tenant-a.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant A",
    });
    const { item } = await seedItem();

    await expect(
      createVariant(restaurantA.id, item.id, { name: "Small", priceCents: 1000 })
    ).rejects.toBeInstanceOf(VariantMenuItemNotInRestaurantError);
  });

  it("updates and deletes a variant", async () => {
    const { restaurant, item } = await seedItem();
    const variant = await createVariant(restaurant.id, item.id, { name: "Small", priceCents: 15000 });

    const updated = await updateVariant(restaurant.id, item.id, variant.id, { priceCents: 16000 });
    expect(updated.priceCents).toBe(16000);

    await deleteVariant(restaurant.id, item.id, variant.id);
    const { item: reloaded } = await (await import("@/lib/menu/items")).getMenuItemById(
      restaurant.id,
      item.id
    );
    expect(reloaded).toBeDefined();
  });
});

describe("menu add-ons", () => {
  beforeEach(resetDatabase);

  async function seedItem() {
    const { restaurant } = await registerRestaurantOwner({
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
    return { restaurant, item };
  }

  it("creates, updates, and deletes an add-on", async () => {
    const { restaurant, item } = await seedItem();
    const addon = await createAddon(restaurant.id, item.id, { name: "Extra shot", priceCents: 3000 });
    expect(addon.priceCents).toBe(3000);

    const updated = await updateAddon(restaurant.id, item.id, addon.id, { priceCents: 3500 });
    expect(updated.priceCents).toBe(3500);

    await deleteAddon(restaurant.id, item.id, addon.id);
  });

  it("defaults price to 0 when not given (e.g. a free customization)", async () => {
    const { restaurant, item } = await seedItem();
    const addon = await createAddon(restaurant.id, item.id, { name: "No sugar" });
    expect(addon.priceCents).toBe(0);
  });

  it("rejects a duplicate add-on name on the same item", async () => {
    const { restaurant, item } = await seedItem();
    await createAddon(restaurant.id, item.id, { name: "Extra shot", priceCents: 3000 });
    await expect(
      createAddon(restaurant.id, item.id, { name: "Extra shot", priceCents: 4000 })
    ).rejects.toBeInstanceOf(AddonNameConflictError);
  });
});
