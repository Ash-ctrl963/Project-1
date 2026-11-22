import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateVariantSchema } from "@/lib/validation/menu";
import { updateVariant, deleteVariant, VariantNameConflictError, VariantNotFoundError } from "@/lib/menu/variants";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ itemId: string; variantId: string }>;
}

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateVariantSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const variant = await updateVariant(
      guard.context.restaurant.id,
      params.itemId,
      params.variantId,
      parsed.data
    );

    await recordAuditEvent({
      action: "menu_item_variant.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItemVariant",
      entityId: variant.id,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ variant });
  } catch (err) {
    if (err instanceof VariantNotFoundError) return apiError(404, err.message);
    if (err instanceof VariantNameConflictError) {
      return apiError(409, err.message, "VARIANT_NAME_CONFLICT");
    }
    console.error("Variant update failed:", err);
    return apiError(500, "Something went wrong while updating the variant");
  }
}

export async function DELETE(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    await deleteVariant(guard.context.restaurant.id, params.itemId, params.variantId);

    await recordAuditEvent({
      action: "menu_item_variant.delete",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItemVariant",
      entityId: params.variantId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof VariantNotFoundError) return apiError(404, err.message);
    console.error("Variant deletion failed:", err);
    return apiError(500, "Something went wrong while deleting the variant");
  }
}
