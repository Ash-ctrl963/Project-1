import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { rotateTableToken, TableNotFoundError } from "@/lib/tables/service";
import { buildOrderingUrl } from "@/lib/tables/tokens";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiSuccess, getClientIp } from "@/lib/http";

// Rotating a QR token invalidates the currently-printed code -- restricted
// to management roles rather than every floor role, since it's a "someone
// lost/compromised the printed code" action, not routine floor operation.
export async function POST(
  request: Request,
  { params: paramsPromise }: { params: Promise<{ tableId: string }> }
) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    const newToken = await rotateTableToken(guard.context.restaurant.id, params.tableId);

    await recordAuditEvent({
      action: "table.rotate_token",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Table",
      entityId: params.tableId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({
      orderingUrl: buildOrderingUrl(guard.context.restaurant.slug, newToken.token),
    });
  } catch (err) {
    if (err instanceof TableNotFoundError) return apiError(404, err.message);
    console.error("Table token rotation failed:", err);
    return apiError(500, "Something went wrong while rotating the table's QR code");
  }
}
