import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createAddonSchema } from "@/lib/validation/menu";
import { createAddon, AddonNameConflictError, MenuItemNotInRestaurantError } from "@/lib/menu/addons";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ itemId: string }>;
}

export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createAddonSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const addon = await createAddon(guard.context.restaurant.id, params.itemId, parsed.data);

    await recordAuditEvent({
      action: "menu_addon.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuAddon",
      entityId: addon.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ addon }, 201);
  } catch (err) {
    if (err instanceof MenuItemNotInRestaurantError) return apiError(400, err.message);
    if (err instanceof AddonNameConflictError) {
      return apiError(409, err.message, "ADDON_NAME_CONFLICT");
    }
    console.error("Add-on creation failed:", err);
    return apiError(500, "Something went wrong while creating the add-on");
  }
}
