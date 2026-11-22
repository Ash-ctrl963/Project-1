import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { menuItems, menuItemVariants } from "@/db/schema";
import type { CreateVariantInput, UpdateVariantInput } from "@/lib/validation/menu";

export class VariantNameConflictError extends Error {
  constructor() {
    super("A variant with this name already exists for this item");
    this.name = "VariantNameConflictError";
  }
}

export class VariantNotFoundError extends Error {
  constructor() {
    super("Variant not found");
    this.name = "VariantNotFoundError";
  }
}

export class MenuItemNotInRestaurantError extends Error {
  constructor() {
    super("That menu item does not belong to this restaurant");
    this.name = "MenuItemNotInRestaurantError";
  }
}

async function assertItemBelongsToRestaurant(
  tx: Tx,
  restaurantId: string,
  menuItemId: string
) {
  const [item] = await tx
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(and(eq(menuItems.id, menuItemId), eq(menuItems.restaurantId, restaurantId)))
    .limit(1);
  if (!item) throw new MenuItemNotInRestaurantError();
}

export async function createVariant(
  restaurantId: string,
  menuItemId: string,
  input: CreateVariantInput
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    await assertItemBelongsToRestaurant(tx, restaurantId, menuItemId);

    const [existing] = await tx
      .select({ id: menuItemVariants.id })
      .from(menuItemVariants)
      .where(and(eq(menuItemVariants.menuItemId, menuItemId), eq(menuItemVariants.name, input.name)))
      .limit(1);
    if (existing) throw new VariantNameConflictError();

    // Only one variant can be the pre-selected default within a group.
    if (input.isDefault) {
      await tx
        .update(menuItemVariants)
        .set({ isDefault: false })
        .where(eq(menuItemVariants.menuItemId, menuItemId));
    }

    const [variant] = await tx
      .insert(menuItemVariants)
      .values({
        id: createId(),
        restaurantId,
        menuItemId,
        name: input.name,
        priceCents: input.priceCents,
        isDefault: input.isDefault ?? false,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();
    if (!variant) throw new Error("Failed to create variant");
    return variant;
  });
}

export async function updateVariant(
  restaurantId: string,
  menuItemId: string,
  variantId: string,
  input: UpdateVariantInput
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(menuItemVariants)
      .where(and(eq(menuItemVariants.id, variantId), eq(menuItemVariants.menuItemId, menuItemId)))
      .limit(1);
    if (!existing) throw new VariantNotFoundError();

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: menuItemVariants.id })
        .from(menuItemVariants)
        .where(
          and(eq(menuItemVariants.menuItemId, menuItemId), eq(menuItemVariants.name, input.name))
        )
        .limit(1);
      if (conflict) throw new VariantNameConflictError();
    }

    if (input.isDefault) {
      await tx
        .update(menuItemVariants)
        .set({ isDefault: false })
        .where(eq(menuItemVariants.menuItemId, menuItemId));
    }

    const [updated] = await tx
      .update(menuItemVariants)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.priceCents !== undefined ? { priceCents: input.priceCents } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(menuItemVariants.id, variantId))
      .returning();
    if (!updated) throw new VariantNotFoundError();
    return updated;
  });
}

export async function deleteVariant(
  restaurantId: string,
  menuItemId: string,
  variantId: string
): Promise<void> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: menuItemVariants.id })
      .from(menuItemVariants)
      .where(and(eq(menuItemVariants.id, variantId), eq(menuItemVariants.menuItemId, menuItemId)))
      .limit(1);
    if (!existing) throw new VariantNotFoundError();
    await tx.delete(menuItemVariants).where(eq(menuItemVariants.id, variantId));
  });
}
