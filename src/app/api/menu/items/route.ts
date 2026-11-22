import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createMenuItemSchema } from "@/lib/validation/menu";
import {
  listMenuItems,
  createMenuItem,
  MenuItemNameConflictError,
  CategoryNotInRestaurantError,
} from "@/lib/menu/items";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function GET(request: Request) {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const categoryId = new URL(request.url).searchParams.get("categoryId") ?? undefined;
  const items = await listMenuItems(guard.context.restaurant.id, categoryId);

  return apiSuccess({ items });
}

export async function POST(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createMenuItemSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await createMenuItem(guard.context.restaurant.id, parsed.data);

    await recordAuditEvent({
      action: "menu_item.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItem",
      entityId: result.item.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ item: result }, 201);
  } catch (err) {
    if (err instanceof CategoryNotInRestaurantError) return apiError(400, err.message);
    if (err instanceof MenuItemNameConflictError) {
      return apiError(409, err.message, "MENU_ITEM_NAME_CONFLICT");
    }
    console.error("Menu item creation failed:", err);
    return apiError(500, "Something went wrong while creating the menu item");
  }
}
