import { createId } from "@paralleldrive/cuid2";
import { handleRazorpayWebhook } from "@/lib/payments/service";
import {
  verifyWebhookSignature,
  isRazorpayConfigured,
} from "@/lib/payments/razorpay";
import { recordAuditEvent } from "@/lib/audit/log";
import { getClientIp } from "@/lib/http";

// Must not be cached or statically analysed; every delivery is unique.
export const dynamic = "force-dynamic";

/**
 * Razorpay webhook receiver -- the AUTHORITATIVE path for marking an order
 * paid. The browser's own "payment succeeded" report is a convenience;
 * this is the source of truth.
 *
 * Two things here are easy to get subtly wrong and are done deliberately:
 *
 * 1. THE RAW BODY IS READ AS TEXT AND VERIFIED BEFORE ANY PARSING.
 *    Razorpay signs the exact bytes it sent. Parsing to JSON and
 *    re-serializing can reorder keys or change whitespace, producing a
 *    different digest and rejecting perfectly valid webhooks (or, worse,
 *    tempting someone to "fix" it by skipping verification). Nothing is
 *    parsed until the signature is confirmed.
 *
 * 2. THE RESPONSE IS 200 FOR ALMOST EVERYTHING.
 *    A non-2xx tells Razorpay to retry. A payload we genuinely cannot use
 *    -- an unknown event type, a payment from another environment sharing
 *    the same account -- will never succeed on retry, so it is recorded and
 *    acknowledged. Only an INVALID SIGNATURE gets a 4xx (it should never
 *    happen legitimately and must be visible), and an unexpected server
 *    error gets a 5xx so a transient failure IS retried.
 */
export async function POST(request: Request) {
  if (!isRazorpayConfigured()) {
    // Nothing can be verified without the secret, so nothing is trusted.
    return new Response(JSON.stringify({ error: "Payments not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  const signature = request.headers.get("x-razorpay-signature");
  // Razorpay events are a few KB. Cap before buffering so an unauthenticated
  // caller can't make us hold a huge body just to fail the signature check.
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > 256 * 1024) {
    return Response.json({ error: "Payload too large" }, { status: 413 });
  }
  const rawBody = await request.text();
  if (rawBody.length > 256 * 1024) return Response.json({ error: "Payload too large" }, { status: 413 });

  if (!signature || !verifyWebhookSignature(rawBody, signature)) {
    await recordAuditEvent({
      action: "payment.webhook_signature_invalid",
      metadata: { hasSignature: Boolean(signature) },
      ipAddress: getClientIp(request),
    }).catch(() => {});

    return new Response(JSON.stringify({ error: "Invalid signature" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: "Malformed payload" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const eventType = typeof payload.event === "string" ? payload.event : "unknown";
  // Razorpay sends x-razorpay-event-id; fall back to a generated id so a
  // delivery without one is still recorded rather than silently dropped.
  // (A generated id can't dedupe, but a missing header is itself abnormal
  // and the payment-level unique constraints still prevent double payment.)
  const eventId = request.headers.get("x-razorpay-event-id") ?? `generated_${createId()}`;

  try {
    const result = await handleRazorpayWebhook({ eventId, eventType, payload });

    return new Response(
      JSON.stringify({
        received: true,
        handled: result.handled,
        duplicate: result.duplicate,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Webhook processing failed:", err);
    // Genuine server-side failure: 500 so Razorpay retries.
    return new Response(JSON.stringify({ error: "Processing failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
