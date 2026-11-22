import { z } from "zod";
import {
  verifyAndRecordPayment,
  PaymentNotFoundError,
  PaymentAmountMismatchError,
  PaymentNotCapturedError,
  PaymentsNotConfiguredError,
  SignatureVerificationError,
} from "@/lib/payments/service";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

const schema = z.object({
  razorpayOrderId: z.string().trim().min(1).max(120),
  razorpayPaymentId: z.string().trim().min(1).max(120),
  signature: z.string().trim().min(1).max(256),
});

/**
 * Public: the browser reporting a completed payment.
 *
 * This endpoint does NOT take the client's word for it. It verifies the
 * HMAC signature, then independently asks Razorpay whether the payment was
 * actually captured and for how much, and only then marks the order paid.
 * A forged or replayed call fails at the first step; a signature-valid but
 * uncaptured payment fails at the second.
 *
 * The webhook is the authoritative path -- this endpoint exists so the
 * guest sees confirmation immediately rather than waiting on delivery.
 * Both converge on the same idempotent markOrderPaid().
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await verifyAndRecordPayment(parsed.data);
    return apiSuccess({ orderId: result.orderId, alreadyPaid: result.alreadyPaid });
  } catch (err) {
    if (err instanceof SignatureVerificationError) {
      // Worth an audit trail: a bad signature here is either a bug or an
      // attempt to forge a payment confirmation.
      await recordAuditEvent({
        action: "payment.signature_invalid",
        metadata: { razorpayOrderId: parsed.data.razorpayOrderId },
        ipAddress: getClientIp(request),
      }).catch(() => {});
      return apiError(400, "Payment verification failed", "SIGNATURE_INVALID");
    }
    if (err instanceof PaymentsNotConfiguredError) {
      return apiError(503, "Online payment isn't available right now");
    }
    if (err instanceof PaymentNotFoundError) return apiError(404, "Payment not found");
    if (err instanceof PaymentNotCapturedError) return apiError(409, err.message);
    if (err instanceof PaymentAmountMismatchError) {
      await recordAuditEvent({
        action: "payment.amount_mismatch",
        metadata: { razorpayOrderId: parsed.data.razorpayOrderId },
        ipAddress: getClientIp(request),
      }).catch(() => {});
      return apiError(409, err.message, "AMOUNT_MISMATCH");
    }
    console.error("Payment verification failed:", err);
    return apiError(500, "Something went wrong verifying your payment");
  }
}
