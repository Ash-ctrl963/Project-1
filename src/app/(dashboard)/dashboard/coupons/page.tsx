import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { listCoupons } from "@/lib/coupons/service";
import { listBranches } from "@/lib/branches/service";
import { listCategories } from "@/lib/menu/categories";
import { listMenuItems } from "@/lib/menu/items";
import { CouponsManager } from "@/components/coupons/CouponsManager";

export default async function CouponsPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);
  const restaurant = context!.restaurant;
  const role = context!.membership.role;

  const [coupons, branches, categories, items] = await Promise.all([
    listCoupons(restaurant.id),
    listBranches(restaurant.id),
    listCategories(restaurant.id),
    listMenuItems(restaurant.id),
  ]);

  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Coupons</h1>
      <p className="mb-8 font-sans text-slate">
        Discounts guests can apply from the ordering page. Scope a coupon to the whole
        restaurant, a single branch, a menu category, or one item.
      </p>

      <CouponsManager
        initialCoupons={coupons}
        branches={branches}
        categories={categories}
        items={items.map((e) => e.item)}
        role={role}
      />
    </div>
  );
}
