import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext, getBranchesForRestaurant } from "@/lib/tenant/context";

export default async function DashboardHomePage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);
  const branches = await getBranchesForRestaurant(context!.restaurant.id);

  return (
    <div className="max-w-2xl">
      <h1 className="mb-1 font-display text-3xl text-ink">
        Welcome, {user!.fullName.split(" ")[0]}
      </h1>
      <p className="mb-8 font-sans text-slate">
        {context!.restaurant.name} &middot; {branches.length} branch
        {branches.length === 1 ? "" : "es"}
      </p>

      <div className="rounded-lg border border-line bg-white p-6">
        <p className="mb-3 font-sans text-sm font-medium text-ink">
          Phase 1 is live: accounts, tenant isolation, and this dashboard shell.
        </p>
        <ul className="space-y-2 font-sans text-sm text-slate">
          <li>Menu management, tables, and QR codes arrive in Phase 2–3.</li>
          <li>Customer ordering and live order tracking arrive in Phase 4–5.</li>
          <li>Payments, analytics, and the AI layer follow in later phases.</li>
        </ul>
      </div>
    </div>
  );
}
