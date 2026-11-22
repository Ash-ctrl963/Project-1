import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateCategorySchema } from "@/lib/validation/menu";
import {
  updateCategory,
  deleteCategory,
  CategoryNameConflictError,
  CategoryNotFoundError,
  CategoryHasItemsError,
} from "@/lib/menu/categories";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ categoryId: string }>;
}

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateCategorySchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const category = await updateCategory(
      guard.context.restaurant.id,
      params.categoryId,
      parsed.data
    );

    await recordAuditEvent({
      action: "menu_category.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuCategory",
      entityId: category.id,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ category });
  } catch (err) {
    if (err instanceof CategoryNotFoundError) return apiError(404, err.message);
    if (err instanceof CategoryNameConflictError) {
      return apiError(409, err.message, "CATEGORY_NAME_CONFLICT");
    }
    console.error("Category update failed:", err);
    return apiError(500, "Something went wrong while updating the category");
  }
}

export async function DELETE(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    await deleteCategory(guard.context.restaurant.id, params.categoryId);

    await recordAuditEvent({
      action: "menu_category.delete",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuCategory",
      entityId: params.categoryId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof CategoryNotFoundError) return apiError(404, err.message);
    if (err instanceof CategoryHasItemsError) {
      return apiError(409, err.message, "CATEGORY_HAS_ITEMS");
    }
    console.error("Category deletion failed:", err);
    return apiError(500, "Something went wrong while deleting the category");
  }
}
