import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getReviewSettings, setReviewUrl } from "@/lib/reviews/service";
import { InvalidReviewUrlError } from "@/lib/reviews/url";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

const bodySchema = z.object({
  // Empty string or null clears the link (back to the built-in placeholder).
  reviewUrl: z.string().max(600).nullable(),
  // Send guests to the review page right after they order/pay.
  redirectOnOrder: z.boolean().optional(),
});

export async function GET() {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;
  return apiSuccess(await getReviewSettings(guard.context.restaurant.id));
}

export async function PUT(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const reviewUrl = await setReviewUrl(
      guard.context.restaurant.id,
      parsed.data.reviewUrl,
      parsed.data.redirectOnOrder
    );
    const settings = await getReviewSettings(guard.context.restaurant.id);
    await recordAuditEvent({
      action: "settings.review_url_changed",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      metadata: { configured: reviewUrl !== null, redirectOnOrder: settings.redirectOnOrder },
      ipAddress: getClientIp(request),
    });
    return apiSuccess(settings);
  } catch (err) {
    if (err instanceof InvalidReviewUrlError) return apiError(422, err.message, "INVALID_REVIEW_URL");
    console.error("Saving review URL failed:", err);
    return apiError(500, "Something went wrong while saving");
  }
}
