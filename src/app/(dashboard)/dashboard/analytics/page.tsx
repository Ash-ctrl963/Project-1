import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { resolveRange } from "@/lib/analytics/range";
import { getAnalytics, getRestaurantTimezone } from "@/lib/analytics/service";
import { AnalyticsDashboard } from "@/components/analytics/AnalyticsDashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);

  if (!MANAGEMENT_ROLES.includes(context!.membership.role)) {
    return (
      <div>
        <h1 className="mb-1 font-display text-3xl text-ink">Analytics</h1>
        <p className="font-sans text-slate">Analytics are limited to owners and managers.</p>
      </div>
    );
  }

  const timezone = await getRestaurantTimezone(context!.restaurant.id);
  const range = resolveRange("last7", timezone);
  const report = await getAnalytics(context!.restaurant.id, range);
  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Analytics</h1>
      <p className="mb-8 font-sans text-slate">
        Live figures from your orders, in {timezone} time. Cancelled and
        refunded orders are excluded.
      </p>
      <AnalyticsDashboard initial={JSON.parse(JSON.stringify(report))} />
    </div>
  );
}
