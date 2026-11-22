import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext } from "@/lib/tenant/context";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getRestaurantTimezone } from "@/lib/analytics/service";
import { getInsights } from "@/lib/ai/insights";
import { isLlmConfigured } from "@/lib/ai/llm";
import { InsightsView } from "@/components/insights/InsightsView";
import { AssistantChat } from "@/components/insights/AssistantChat";

export const dynamic = "force-dynamic";

export default async function InsightsPage() {
  const user = await getCurrentUser();
  const context = await getTenantContext(user!.id);

  if (!MANAGEMENT_ROLES.includes(context!.membership.role)) {
    return (
      <div>
        <h1 className="mb-1 font-display text-3xl text-ink">Insights</h1>
        <p className="font-sans text-slate">Insights are limited to owners and managers.</p>
      </div>
    );
  }

  const timezone = await getRestaurantTimezone(context!.restaurant.id);
  const insights = await getInsights(context!.restaurant.id, timezone);
  return (
    <div>
      <h1 className="mb-1 font-display text-3xl text-ink">Insights</h1>
      <p className="mb-8 max-w-2xl font-sans text-slate">
        Forecasts, menu and customer patterns, and unusual activity, worked out from your own
        orders. These are estimates to help you plan; they never change prices, orders or payments.
      </p>
      <AssistantChat aiEnabled={isLlmConfigured()} />
      <InsightsView data={JSON.parse(JSON.stringify(insights))} timezone={timezone} />
    </div>
  );
}
