import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { menuItems, menuAddons } from "@/db/schema";
import type { CreateAddonInput, UpdateAddonInput } from "@/lib/validation/menu";

export class AddonNameConflictError extends Error {
  constructor() {
    super("An add-on with this name already exists for this item");
    this.name = "AddonNameConflictError";
  }
}

export class AddonNotFoundError extends Error {
  constructor() {
    super("Add-on not found");
    this.name = "AddonNotFoundError";
  }
}

export class MenuItemNotInRestaurantError extends Error {
  constructor() {
    super("That menu item does not belong to this restaurant");
    this.name = "MenuItemNotInRestaurantError";
  }
}

async function assertItemBelongsToRestaurant(tx: Tx, restaurantId: string, menuItemId: string) {
  const [item] = await tx
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(and(eq(menuItems.id, menuItemId), eq(menuItems.restaurantId, restaurantId)))
    .limit(1);
  if (!item) throw new MenuItemNotInRestaurantError();
}

export async function createAddon(restaurantId: string, menuItemId: string, input: CreateAddonInput) {
  return withRlsContext({ restaurantId }, async (tx) => {
    await assertItemBelongsToRestaurant(tx, restaurantId, menuItemId);

    const [existing] = await tx
      .select({ id: menuAddons.id })
      .from(menuAddons)
      .where(and(eq(menuAddons.menuItemId, menuItemId), eq(menuAddons.name, input.name)))
      .limit(1);
    if (existing) throw new AddonNameConflictError();

    const [addon] = await tx
      .insert(menuAddons)
      .values({
        id: createId(),
        restaurantId,
        menuItemId,
        name: input.name,
        priceCents: input.priceCents ?? 0,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();
    if (!addon) throw new Error("Failed to create add-on");
    return addon;
  });
}

export async function updateAddon(
  restaurantId: string,
  menuItemId: string,
  addonId: string,
  input: UpdateAddonInput
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(menuAddons)
      .where(and(eq(menuAddons.id, addonId), eq(menuAddons.menuItemId, menuItemId)))
      .limit(1);
    if (!existing) throw new AddonNotFoundError();

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: menuAddons.id })
        .from(menuAddons)
        .where(and(eq(menuAddons.menuItemId, menuItemId), eq(menuAddons.name, input.name)))
        .limit(1);
      if (conflict) throw new AddonNameConflictError();
    }

    const [updated] = await tx
      .update(menuAddons)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(menuAddons.id, addonId))
      .returning();
    if (!updated) throw new AddonNotFoundError();
    return updated;
  });
}

export async function deleteAddon(
  restaurantId: string,
  menuItemId: string,
  addonId: string
): Promise<void> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: menuAddons.id })
      .from(menuAddons)
      .where(and(eq(menuAddons.id, addonId), eq(menuAddons.menuItemId, menuItemId)))
      .limit(1);
    if (!existing) throw new AddonNotFoundError();
    await tx.delete(menuAddons).where(eq(menuAddons.id, addonId));
  });
}
