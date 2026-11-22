import { requireTenantContext } from "@/lib/auth/requireContext";
import { updateOrderStatusSchema } from "@/lib/validation/orders";
import { updateOrderStatus, OrderNotFoundError } from "@/lib/orders/service";
import {
  InvalidStatusTransitionError,
  StatusTransitionNotPermittedError,
} from "@/lib/orders/stateMachine";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ orderId: string }>;
}

/**
 * Moves an order through the state machine.
 *
 * Note there is no role list on requireTenantContext here, unlike every
 * other write route in the codebase: which roles may perform a transition
 * depends on the *target status* (KITCHEN can mark PREPARING but not
 * REFUNDED), so a single route-level list couldn't express it. The check
 * still happens before any write, inside assertTransitionAllowed -- it's
 * just keyed on the transition rather than the route.
 */
export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateOrderStatusSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const order = await updateOrderStatus(
      guard.context.restaurant.id,
      params.orderId,
      parsed.data.status,
      { userId: guard.context.user.id, role: guard.context.membership.role },
      parsed.data.note
    );

    await recordAuditEvent({
      action: "order.status_change",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Order",
      entityId: order.id,
      metadata: { status: parsed.data.status, orderNumber: order.orderNumber },
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ order });
  } catch (err) {
    if (err instanceof OrderNotFoundError) return apiError(404, err.message);
    if (err instanceof InvalidStatusTransitionError) {
      return apiError(409, err.message, "INVALID_STATUS_TRANSITION");
    }
    if (err instanceof StatusTransitionNotPermittedError) {
      return apiError(403, err.message, "TRANSITION_NOT_PERMITTED");
    }
    console.error("Order status update failed:", err);
    return apiError(500, "Something went wrong while updating the order");
  }
}
