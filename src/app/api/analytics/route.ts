import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { resolveRange, InvalidRangeError } from "@/lib/analytics/range";
import { getAnalytics, getRestaurantTimezone } from "@/lib/analytics/service";
import { apiError, apiValidationError, apiSuccess } from "@/lib/http";

const querySchema = z.object({
  preset: z.enum(["today", "yesterday", "last7", "last30", "custom"]).default("last7"),
  from: z.string().optional(),
  to: z.string().optional(),
});

/** Owner/manager only: revenue and customer figures are management data. */
export async function GET(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries())
  );
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const tz = await getRestaurantTimezone(guard.context.restaurant.id);
    const range = resolveRange(parsed.data.preset, tz, {
      from: parsed.data.from,
      to: parsed.data.to,
    });
    const report = await getAnalytics(guard.context.restaurant.id, range);
    return apiSuccess({ report });
  } catch (err) {
    if (err instanceof InvalidRangeError) return apiError(422, err.message, "INVALID_RANGE");
    console.error("Analytics failed:", err);
    return apiError(500, "Something went wrong while building the report");
  }
}
