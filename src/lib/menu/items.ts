import { eq, and, inArray } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { menuCategories, menuItems, menuItemVariants, menuAddons } from "@/db/schema";
import type { CreateMenuItemInput, UpdateMenuItemInput } from "@/lib/validation/menu";

export class MenuItemNameConflictError extends Error {
  constructor() {
    super("A menu item with this name already exists");
    this.name = "MenuItemNameConflictError";
  }
}

export class MenuItemNotFoundError extends Error {
  constructor() {
    super("Menu item not found");
    this.name = "MenuItemNotFoundError";
  }
}

export class CategoryNotInRestaurantError extends Error {
  constructor() {
    super("That category does not belong to this restaurant");
    this.name = "CategoryNotInRestaurantError";
  }
}

export interface MenuItemWithOptions {
  item: typeof menuItems.$inferSelect;
  variants: (typeof menuItemVariants.$inferSelect)[];
  addons: (typeof menuAddons.$inferSelect)[];
}

async function attachOptions(
  tx: Tx,
  rows: (typeof menuItems.$inferSelect)[]
): Promise<MenuItemWithOptions[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  // Two queries for all items, not two per item.
  const variants = await tx
    .select()
    .from(menuItemVariants)
    .where(inArray(menuItemVariants.menuItemId, ids))
    .orderBy(menuItemVariants.sortOrder, menuItemVariants.name);
  const addons = await tx
    .select()
    .from(menuAddons)
    .where(inArray(menuAddons.menuItemId, ids))
    .orderBy(menuAddons.sortOrder, menuAddons.name);
  return rows.map((item) => ({
    item,
    variants: variants.filter((v) => v.menuItemId === item.id),
    addons: addons.filter((a) => a.menuItemId === item.id),
  }));
}

export async function listMenuItems(
  restaurantId: string,
  categoryId?: string
): Promise<MenuItemWithOptions[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const rows = await tx
      .select()
      .from(menuItems)
      .where(
        categoryId
          ? and(eq(menuItems.restaurantId, restaurantId), eq(menuItems.categoryId, categoryId))
          : eq(menuItems.restaurantId, restaurantId)
      )
      .orderBy(menuItems.sortOrder, menuItems.name);
    return attachOptions(tx, rows);
  });
}

export async function getMenuItemById(
  restaurantId: string,
  itemId: string
): Promise<MenuItemWithOptions> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [item] = await tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
      .limit(1);
    if (!item) throw new MenuItemNotFoundError();
    const [result] = await attachOptions(tx, [item]);
    if (!result) throw new MenuItemNotFoundError();
    return result;
  });
}

export async function createMenuItem(
  restaurantId: string,
  input: CreateMenuItemInput
): Promise<MenuItemWithOptions> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [category] = await tx
      .select({ id: menuCategories.id })
      .from(menuCategories)
      .where(
        and(eq(menuCategories.id, input.categoryId), eq(menuCategories.restaurantId, restaurantId))
      )
      .limit(1);
    if (!category) throw new CategoryNotInRestaurantError();

    const [existing] = await tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, restaurantId), eq(menuItems.name, input.name)))
      .limit(1);
    if (existing) throw new MenuItemNameConflictError();

    const [item] = await tx
      .insert(menuItems)
      .values({
        id: createId(),
        restaurantId,
        categoryId: input.categoryId,
        name: input.name,
        description: input.description ?? null,
        priceCents: input.priceCents,
        imageUrl: input.imageUrl ?? null,
        isVegetarian: input.isVegetarian ?? false,
        dietaryTags: input.dietaryTags ?? [],
        isAvailable: input.isAvailable ?? true,
        isPopular: input.isPopular ?? false,
        prepTimeMinutes: input.prepTimeMinutes ?? null,
        taxRateBasisPoints: input.taxRateBasisPoints ?? null,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();
    if (!item) throw new Error("Failed to create menu item");

    return { item, variants: [], addons: [] };
  });
}

export async function updateMenuItem(
  restaurantId: string,
  itemId: string,
  input: UpdateMenuItemInput
): Promise<MenuItemWithOptions> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new MenuItemNotFoundError();

    if (input.categoryId && input.categoryId !== existing.categoryId) {
      const [category] = await tx
        .select({ id: menuCategories.id })
        .from(menuCategories)
        .where(
          and(eq(menuCategories.id, input.categoryId), eq(menuCategories.restaurantId, restaurantId))
        )
        .limit(1);
      if (!category) throw new CategoryNotInRestaurantError();
    }

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: menuItems.id })
        .from(menuItems)
        .where(and(eq(menuItems.restaurantId, restaurantId), eq(menuItems.name, input.name)))
        .limit(1);
      if (conflict) throw new MenuItemNameConflictError();
    }

    const [updated] = await tx
      .update(menuItems)
      .set({
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
        ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
        ...(input.isVegetarian !== undefined ? { isVegetarian: input.isVegetarian } : {}),
        ...(input.dietaryTags !== undefined ? { dietaryTags: input.dietaryTags } : {}),
        ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
        ...(input.isPopular !== undefined ? { isPopular: input.isPopular } : {}),
        ...(input.prepTimeMinutes !== undefined ? { prepTimeMinutes: input.prepTimeMinutes } : {}),
        ...(input.taxRateBasisPoints !== undefined
          ? { taxRateBasisPoints: input.taxRateBasisPoints }
          : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(menuItems.id, itemId))
      .returning();
    if (!updated) throw new MenuItemNotFoundError();

    const [result] = await attachOptions(tx, [updated]);
    if (!result) throw new MenuItemNotFoundError();
    return result;
  });
}

/** Hard delete -- safe even after orders exist, since orders snapshot menu
 * data rather than referencing it live (see ARCHITECTURE.md §4). Variants
 * and add-ons cascade with it. */
export async function deleteMenuItem(restaurantId: string, itemId: string): Promise<void> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new MenuItemNotFoundError();
    await tx.delete(menuItems).where(eq(menuItems.id, itemId));
  });
}
