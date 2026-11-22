import { z } from "zod";
import {
  createPaymentIntent,
  OrderNotPayableError,
  PaymentNotFoundError,
  PaymentsNotConfiguredError,
} from "@/lib/payments/service";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

const schema = z.object({ trackingToken: z.string().trim().min(16).max(128) });

/**
 * Public: starts a payment for an existing order.
 *
 * The body carries only the tracking token -- the amount is read from the
 * order server-side, so a client cannot propose what to charge. The
 * response includes the publishable key id only; the API secret and webhook
 * secret never leave src/lib/payments/razorpay.ts.
 */
export async function POST(request: Request) {
  const ip = getClientIp(request) ?? "unknown";
  const rate = checkRateLimit(`payintent:${ip}`, { limit: 20, windowSeconds: 60 });
  if (!rate.allowed) return apiError(429, "Too many attempts. Please wait a moment.");

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const intent = await createPaymentIntent(parsed.data.trackingToken);
    return apiSuccess({ intent }, 201);
  } catch (err) {
    if (err instanceof PaymentsNotConfiguredError) {
      return apiError(
        503,
        "Online payment isn't available right now",
        "PAYMENTS_NOT_CONFIGURED"
      );
    }
    if (err instanceof PaymentNotFoundError) return apiError(404, "Order not found");
    if (err instanceof OrderNotPayableError) return apiError(409, err.message);
    console.error("Payment intent creation failed:", err);
    return apiError(500, "Something went wrong starting your payment");
  }
}
