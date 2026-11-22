import { requireTenantContext } from "@/lib/auth/requireContext";
import { FLOOR_ROLES } from "@/lib/tenant/roles";
import { updateTableSchema } from "@/lib/validation/tables";
import { updateTable, TableNameConflictError, TableNotFoundError } from "@/lib/tables/service";
import { buildOrderingUrl } from "@/lib/tables/tokens";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function PATCH(
  request: Request,
  { params: paramsPromise }: { params: Promise<{ tableId: string }> }
) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(FLOOR_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateTableSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await updateTable(
      guard.context.restaurant.id,
      params.tableId,
      parsed.data
    );

    await recordAuditEvent({
      action: "table.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Table",
      entityId: result.table.id,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({
      table: {
        ...result.table,
        orderingUrl: result.activeToken
          ? buildOrderingUrl(guard.context.restaurant.slug, result.activeToken.token)
          : null,
      },
    });
  } catch (err) {
    if (err instanceof TableNotFoundError) return apiError(404, err.message);
    if (err instanceof TableNameConflictError) {
      return apiError(409, err.message, "TABLE_NAME_CONFLICT");
    }
    console.error("Table update failed:", err);
    return apiError(500, "Something went wrong while updating the table");
  }
}
