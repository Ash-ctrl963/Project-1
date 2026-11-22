import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createCategorySchema } from "@/lib/validation/menu";
import { listCategories, createCategory, CategoryNameConflictError } from "@/lib/menu/categories";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function GET() {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const categories = await listCategories(guard.context.restaurant.id);
  return apiSuccess({ categories });
}

export async function POST(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createCategorySchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const category = await createCategory(guard.context.restaurant.id, parsed.data);

    await recordAuditEvent({
      action: "menu_category.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuCategory",
      entityId: category.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ category }, 201);
  } catch (err) {
    if (err instanceof CategoryNameConflictError) {
      return apiError(409, err.message, "CATEGORY_NAME_CONFLICT");
    }
    console.error("Category creation failed:", err);
    return apiError(500, "Something went wrong while creating the category");
  }
}
