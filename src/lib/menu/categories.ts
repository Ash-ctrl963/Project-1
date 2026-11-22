import { eq, and, count } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext } from "@/db/client";
import { menuCategories, menuItems } from "@/db/schema";
import type { CreateCategoryInput, UpdateCategoryInput } from "@/lib/validation/menu";

export class CategoryNameConflictError extends Error {
  constructor() {
    super("A category with this name already exists");
    this.name = "CategoryNameConflictError";
  }
}

export class CategoryNotFoundError extends Error {
  constructor() {
    super("Category not found");
    this.name = "CategoryNotFoundError";
  }
}

export class CategoryHasItemsError extends Error {
  constructor(public readonly itemCount: number) {
    super(
      `This category still has ${itemCount} item(s) -- move or delete them first`
    );
    this.name = "CategoryHasItemsError";
  }
}

export async function listCategories(restaurantId: string) {
  return withRlsContext({ restaurantId }, (tx) =>
    tx
      .select()
      .from(menuCategories)
      .where(eq(menuCategories.restaurantId, restaurantId))
      .orderBy(menuCategories.sortOrder, menuCategories.name)
  );
}

export async function createCategory(restaurantId: string, input: CreateCategoryInput) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: menuCategories.id })
      .from(menuCategories)
      .where(and(eq(menuCategories.restaurantId, restaurantId), eq(menuCategories.name, input.name)))
      .limit(1);
    if (existing) throw new CategoryNameConflictError();

    const [category] = await tx
      .insert(menuCategories)
      .values({
        id: createId(),
        restaurantId,
        name: input.name,
        description: input.description ?? null,
        sortOrder: input.sortOrder ?? 0,
      })
      .returning();
    if (!category) throw new Error("Failed to create category");
    return category;
  });
}

export async function updateCategory(
  restaurantId: string,
  categoryId: string,
  input: UpdateCategoryInput
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(menuCategories)
      .where(and(eq(menuCategories.id, categoryId), eq(menuCategories.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new CategoryNotFoundError();

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: menuCategories.id })
        .from(menuCategories)
        .where(and(eq(menuCategories.restaurantId, restaurantId), eq(menuCategories.name, input.name)))
        .limit(1);
      if (conflict) throw new CategoryNameConflictError();
    }

    const [updated] = await tx
      .update(menuCategories)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(menuCategories.id, categoryId))
      .returning();
    if (!updated) throw new CategoryNotFoundError();
    return updated;
  });
}

/**
 * Hard delete. Safe for any items that might reference this category in the
 * future because order_items will always store a menu snapshot rather than
 * a live foreign key (see ARCHITECTURE.md §4) -- but a category that still
 * has items today is refused rather than silently orphaning or cascading,
 * so an admin makes an explicit move-or-delete-items-first decision.
 */
export async function deleteCategory(restaurantId: string, categoryId: string): Promise<void> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select({ id: menuCategories.id })
      .from(menuCategories)
      .where(and(eq(menuCategories.id, categoryId), eq(menuCategories.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new CategoryNotFoundError();

    const [row] = await tx
      .select({ value: count() })
      .from(menuItems)
      .where(eq(menuItems.categoryId, categoryId));
    const itemCount = row?.value ?? 0;
    if (itemCount > 0) throw new CategoryHasItemsError(itemCount);

    await tx.delete(menuCategories).where(eq(menuCategories.id, categoryId));
  });
}
