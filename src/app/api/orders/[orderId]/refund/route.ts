import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import {
  refundPayment,
  PaymentNotFoundError,
  PaymentAmountMismatchError,
  PaymentsNotConfiguredError,
} from "@/lib/payments/service";
import { updateOrderStatus, OrderNotFoundError } from "@/lib/orders/service";
import { InvalidStatusTransitionError } from "@/lib/orders/stateMachine";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

const schema = z.object({
  amountCents: z.number().int().positive().optional(), // omitted = full refund
  reason: z.string().trim().max(300).optional(),
});

interface Params {
  params: Promise<{ orderId: string }>;
}

/**
 * Staff-initiated refund. Restricted to management: refunds move real money
 * and were already the most tightly scoped transition in the Phase 5 state
 * machine, so the same bar applies here.
 *
 * A FULL refund also transitions the order to REFUNDED, which is what frees
 * the table and closes the order out. A PARTIAL refund deliberately does
 * not -- the guest still has their food and the order is still live.
 */
export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = (await readJsonBody(request)) ?? {};
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await refundPayment({
      restaurantId: guard.context.restaurant.id,
      orderId: params.orderId,
      amountCents: parsed.data.amountCents,
      reason: parsed.data.reason,
      actor: { userId: guard.context.user.id, role: guard.context.membership.role },
    });

    let orderRefunded = false;
    if (parsed.data.amountCents == null) {
      try {
        await updateOrderStatus(
          guard.context.restaurant.id,
          params.orderId,
          "REFUNDED",
          { userId: guard.context.user.id, role: guard.context.membership.role },
          parsed.data.reason
        );
        orderRefunded = true;
      } catch (err) {
        // The money has already moved at this point. If the order can't
        // legally transition (it was somehow already terminal), that's
        // reported rather than swallowed -- but the refund itself stands
        // and is recorded, which is the honest outcome.
        if (!(err instanceof InvalidStatusTransitionError)) throw err;
      }
    }

    await recordAuditEvent({
      action: "payment.refund",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Order",
      entityId: params.orderId,
      metadata: {
        refundId: result.refundId,
        amountCents: result.amountCents,
        full: parsed.data.amountCents == null,
        orderRefunded,
      },
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ refund: result, orderRefunded });
  } catch (err) {
    if (err instanceof PaymentsNotConfiguredError) {
      return apiError(503, "Refunds aren't available — payments are not configured");
    }
    if (err instanceof PaymentNotFoundError) {
      return apiError(404, "No captured payment found for this order");
    }
    if (err instanceof PaymentAmountMismatchError) {
      return apiError(422, "Refund amount is more than what was paid");
    }
    if (err instanceof OrderNotFoundError) return apiError(404, err.message);
    console.error("Refund failed:", err);
    return apiError(500, "Something went wrong issuing the refund");
  }
}
