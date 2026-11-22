import { eq, and, inArray } from "drizzle-orm";
import { withRlsContext } from "@/db/client";
import { menuCategories, menuItems, menuItemVariants, menuAddons } from "@/db/schema";

export interface PublicMenuItem {
  item: typeof menuItems.$inferSelect;
  variants: (typeof menuItemVariants.$inferSelect)[];
  addons: (typeof menuAddons.$inferSelect)[];
}

export interface PublicMenuCategory {
  category: typeof menuCategories.$inferSelect;
  items: PublicMenuItem[];
}

/**
 * The guest-facing menu for a resolved restaurant: only `isActive`
 * categories/items/variants/addons -- admin-hidden rows never reach a
 * guest. `isAvailable` ("sold out today") is deliberately NOT filtered out
 * here, unlike `isActive`: a sold-out item still shows on the menu (so a
 * guest can see it exists and try again another day) but is marked
 * unavailable for ordering, which is exactly the distinction
 * ARCHITECTURE.md draws between the two flags. Empty categories (no active
 * items) are dropped so the guest menu doesn't show a heading with nothing
 * under it.
 */
export async function getPublicMenu(restaurantId: string): Promise<PublicMenuCategory[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const categoryRows = await tx
      .select()
      .from(menuCategories)
      .where(and(eq(menuCategories.restaurantId, restaurantId), eq(menuCategories.isActive, true)))
      .orderBy(menuCategories.sortOrder, menuCategories.name);

    const itemRows = await tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, restaurantId), eq(menuItems.isActive, true)))
      .orderBy(menuItems.sortOrder, menuItems.name);

    const itemIds = itemRows.map((i) => i.id);
    const variantsByItem = new Map<string, (typeof menuItemVariants.$inferSelect)[]>();
    const addonsByItem = new Map<string, (typeof menuAddons.$inferSelect)[]>();

    // One query per child table for ALL items (not two per item): this is the
    // page every QR/NFC scan loads, so its cost must not grow with menu size.
    if (itemIds.length > 0) {
      const variantRows = await tx
        .select()
        .from(menuItemVariants)
        .where(and(inArray(menuItemVariants.menuItemId, itemIds), eq(menuItemVariants.isActive, true)))
        .orderBy(menuItemVariants.sortOrder, menuItemVariants.name);
      for (const v of variantRows) {
        const list = variantsByItem.get(v.menuItemId) ?? [];
        list.push(v);
        variantsByItem.set(v.menuItemId, list);
      }

      const addonRows = await tx
        .select()
        .from(menuAddons)
        .where(and(inArray(menuAddons.menuItemId, itemIds), eq(menuAddons.isActive, true)))
        .orderBy(menuAddons.sortOrder, menuAddons.name);
      for (const a of addonRows) {
        const list = addonsByItem.get(a.menuItemId) ?? [];
        list.push(a);
        addonsByItem.set(a.menuItemId, list);
      }
    }

    const itemsByCategory = new Map<string, PublicMenuItem[]>();
    for (const item of itemRows) {
      const list = itemsByCategory.get(item.categoryId) ?? [];
      list.push({
        item,
        variants: variantsByItem.get(item.id) ?? [],
        addons: addonsByItem.get(item.id) ?? [],
      });
      itemsByCategory.set(item.categoryId, list);
    }

    return categoryRows
      .map((category) => ({ category, items: itemsByCategory.get(category.id) ?? [] }))
      .filter((c) => c.items.length > 0);
  });
}
