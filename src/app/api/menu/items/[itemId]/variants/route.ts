import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createVariantSchema } from "@/lib/validation/menu";
import {
  createVariant,
  VariantNameConflictError,
  MenuItemNotInRestaurantError,
} from "@/lib/menu/variants";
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

  const parsed = createVariantSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const variant = await createVariant(guard.context.restaurant.id, params.itemId, parsed.data);

    await recordAuditEvent({
      action: "menu_item_variant.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "MenuItemVariant",
      entityId: variant.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ variant }, 201);
  } catch (err) {
    if (err instanceof MenuItemNotInRestaurantError) return apiError(400, err.message);
    if (err instanceof VariantNameConflictError) {
      return apiError(409, err.message, "VARIANT_NAME_CONFLICT");
    }
    console.error("Variant creation failed:", err);
    return apiError(500, "Something went wrong while creating the variant");
  }
}
