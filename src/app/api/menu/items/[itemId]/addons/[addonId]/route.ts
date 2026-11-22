import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateAddonSchema } from "@/lib/validation/menu";
import { updateAddon, deleteAddon, AddonNameConflictError, AddonNotFoundError } from "@/lib/menu/addons";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ itemId: string; addonId: string }>;
}

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateAddonSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const addon = await updateAddon(
      guard.context.restaurant.id,
      params.itemId,
      params.addonId,
      parsed.data
    );

    await recordAuditEvent({
      action: "menu_addon.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuAddon",
      entityId: addon.id,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ addon });
  } catch (err) {
    if (err instanceof AddonNotFoundError) return apiError(404, err.message);
    if (err instanceof AddonNameConflictError) {
      return apiError(409, err.message, "ADDON_NAME_CONFLICT");
    }
    console.error("Add-on update failed:", err);
    return apiError(500, "Something went wrong while updating the add-on");
  }
}

export async function DELETE(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    await deleteAddon(guard.context.restaurant.id, params.itemId, params.addonId);

    await recordAuditEvent({
      action: "menu_addon.delete",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuAddon",
      entityId: params.addonId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof AddonNotFoundError) return apiError(404, err.message);
    console.error("Add-on deletion failed:", err);
    return apiError(500, "Something went wrong while deleting the add-on");
  }
}
