import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createCouponSchema } from "@/lib/validation/coupons";
import {
  listCoupons,
  createCoupon,
  CouponCodeConflictError,
  InvalidCouponScopeError,
} from "@/lib/coupons/service";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function GET() {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const coupons = await listCoupons(guard.context.restaurant.id);
  return apiSuccess({ coupons });
}

export async function POST(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createCouponSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const coupon = await createCoupon(guard.context.restaurant.id, parsed.data);

    await recordAuditEvent({
      action: "coupon.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Coupon",
      entityId: coupon.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ coupon }, 201);
  } catch (err) {
    if (err instanceof InvalidCouponScopeError) return apiError(400, err.message);
    if (err instanceof CouponCodeConflictError) {
      return apiError(409, err.message, "COUPON_CODE_CONFLICT");
    }
    console.error("Coupon creation failed:", err);
    return apiError(500, "Something went wrong while creating the coupon");
  }
}
