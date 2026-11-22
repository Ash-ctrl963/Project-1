import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { listCategories } from "@/lib/menu/categories";
import { listMenuItems } from "@/lib/menu/items";
import { MenuManager } from "@/components/menu/MenuManager";

export default async function MenuPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);
  const restaurant = context!.restaurant;
  const role = context!.membership.role;

  const [categories, items] = await Promise.all([
    listCategories(restaurant.id),
    listMenuItems(restaurant.id),
  ]);

  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Menu</h1>
      <p className="mb-8 font-sans text-slate">
        Organize categories and items, and configure variants (e.g. size) and add-ons
        (e.g. extra shot) for each one.
      </p>

      <MenuManager initialCategories={categories} initialItems={items} role={role} />
    </div>
  );
}
