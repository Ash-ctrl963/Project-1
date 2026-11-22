import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import {
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  CategoryNameConflictError,
  CategoryNotFoundError,
  CategoryHasItemsError,
} from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";

describe("menu category management", () => {
  beforeEach(resetDatabase);

  async function seedRestaurant() {
    const { restaurant } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    return restaurant;
  }

  it("creates and lists categories ordered by sortOrder then name", async () => {
    const restaurant = await seedRestaurant();
    await createCategory(restaurant.id, { name: "Desserts", sortOrder: 2 });
    await createCategory(restaurant.id, { name: "Starters", sortOrder: 1 });

    const categories = await listCategories(restaurant.id);
    expect(categories.map((c) => c.name)).toEqual(["Starters", "Desserts"]);
  });

  it("rejects a duplicate category name within the same restaurant", async () => {
    const restaurant = await seedRestaurant();
    await createCategory(restaurant.id, { name: "Starters" });
    await expect(createCategory(restaurant.id, { name: "Starters" })).rejects.toBeInstanceOf(
      CategoryNameConflictError
    );
  });

  it("allows the same category name across two different restaurants", async () => {
    const restaurantA = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    await createCategory(restaurantA.id, { name: "Starters" });
    await expect(createCategory(restaurantB.id, { name: "Starters" })).resolves.toBeDefined();
  });

  it("updates a category and rejects renaming into a conflicting name", async () => {
    const restaurant = await seedRestaurant();
    const a = await createCategory(restaurant.id, { name: "Starters" });
    await createCategory(restaurant.id, { name: "Mains" });

    const updated = await updateCategory(restaurant.id, a.id, { description: "Small plates" });
    expect(updated.description).toBe("Small plates");

    await expect(
      updateCategory(restaurant.id, a.id, { name: "Mains" })
    ).rejects.toBeInstanceOf(CategoryNameConflictError);
  });

  it("throws CategoryNotFoundError for a category id from another restaurant", async () => {
    const restaurantA = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    const categoryB = await createCategory(restaurantB.id, { name: "Starters" });

    await expect(
      updateCategory(restaurantA.id, categoryB.id, { name: "Hijacked" })
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
  });

  it("deletes an empty category", async () => {
    const restaurant = await seedRestaurant();
    const category = await createCategory(restaurant.id, { name: "Starters" });
    await deleteCategory(restaurant.id, category.id);
    expect(await listCategories(restaurant.id)).toHaveLength(0);
  });

  it("refuses to delete a category that still has items", async () => {
    const restaurant = await seedRestaurant();
    const category = await createCategory(restaurant.id, { name: "Starters" });
    await createMenuItem(restaurant.id, {
      categoryId: category.id,
      name: "Spring Rolls",
      priceCents: 25000,
    });

    await expect(deleteCategory(restaurant.id, category.id)).rejects.toBeInstanceOf(
      CategoryHasItemsError
    );
  });
});
