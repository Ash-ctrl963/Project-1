import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateCouponSchema } from "@/lib/validation/coupons";
import {
  updateCoupon,
  deleteCoupon,
  CouponNotFoundError,
  CouponCodeConflictError,
  InvalidCouponScopeError,
} from "@/lib/coupons/service";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ couponId: string }>;
}

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateCouponSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const coupon = await updateCoupon(guard.context.restaurant.id, params.couponId, parsed.data);

    await recordAuditEvent({
      action: "coupon.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Coupon",
      entityId: coupon.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ coupon });
  } catch (err) {
    if (err instanceof CouponNotFoundError) return apiError(404, err.message);
    if (err instanceof InvalidCouponScopeError) return apiError(400, err.message);
    if (err instanceof CouponCodeConflictError) {
      return apiError(409, err.message, "COUPON_CODE_CONFLICT");
    }
    console.error("Coupon update failed:", err);
    return apiError(500, "Something went wrong while updating the coupon");
  }
}

export async function DELETE(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  try {
    await deleteCoupon(guard.context.restaurant.id, params.couponId);

    await recordAuditEvent({
      action: "coupon.delete",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Coupon",
      entityId: params.couponId,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    if (err instanceof CouponNotFoundError) return apiError(404, err.message);
    console.error("Coupon deletion failed:", err);
    return apiError(500, "Something went wrong while deleting the coupon");
  }
}
