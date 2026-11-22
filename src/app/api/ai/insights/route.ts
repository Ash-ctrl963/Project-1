import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getRestaurantTimezone } from "@/lib/analytics/service";
import { getInsights } from "@/lib/ai/insights";
import { apiSuccess } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Owner/manager only. Deterministic insights; no language model involved. */
export async function GET() {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;
  const tz = await getRestaurantTimezone(guard.context.restaurant.id);
  return apiSuccess({ insights: await getInsights(guard.context.restaurant.id, tz) });
}
