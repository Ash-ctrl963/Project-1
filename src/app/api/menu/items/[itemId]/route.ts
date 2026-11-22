import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateMenuItemSchema } from "@/lib/validation/menu";
import {
  updateMenuItem,
  deleteMenuItem,
  MenuItemNameConflictError,
  MenuItemNotFoundError,
  CategoryNotInRestaurantError,
} from "@/lib/menu/items";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ itemId: string }>;
}

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateMenuItemSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await updateMenuItem(guard.context.restaurant.id, params.itemId, parsed.data);

    await recordAuditEvent({
      action: "menu_item.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItem",
      entityId: params.itemId,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ item: result });
  } catch (err) {
    if (err instanceof MenuItemNotFoundError) return apiError(404, err.message);
    if (err instanceof CategoryNotInRestaurantError) return apiError(400, err.message);
    if (err instanceof MenuItemNameConflictError) {
      return apiError(409, err.message, "MENU_ITEM_NAME_CONFLICT");
    }
    console.error("Menu item update failed:", err);
    return apiError(500, "Something went wrong while updating the menu item");
  }
}

export async function DELETE(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    await deleteMenuItem(guard.context.restaurant.id, params.itemId);

    await recordAuditEvent({
      action: "menu_item.delete",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItem",
      entityId: params.itemId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof MenuItemNotFoundError) return apiError(404, err.message);
    console.error("Menu item deletion failed:", err);
    return apiError(500, "Something went wrong while deleting the menu item");
  }
}
