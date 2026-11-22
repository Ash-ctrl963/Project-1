import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Razorpay integration boundary.
 *
 * SECRETS NEVER LEAVE THIS LAYER. `RAZORPAY_KEY_SECRET` and
 * `RAZORPAY_WEBHOOK_SECRET` are read only here, server-side. The only value
 * that may be sent to a browser is `RAZORPAY_KEY_ID`, which is the public
 * key by design -- see publishableKeyId() below, which is the single
 * sanctioned way to obtain it.
 */

export class PaymentsNotConfiguredError extends Error {
  constructor() {
    super("Payments are not configured for this deployment");
    this.name = "PaymentsNotConfiguredError";
  }
}

export class SignatureVerificationError extends Error {
  constructor(message = "Payment signature verification failed") {
    super(message);
    this.name = "SignatureVerificationError";
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new PaymentsNotConfiguredError();
  return value;
}

/** True when this deployment has real Razorpay credentials configured. */
export function isRazorpayConfigured(): boolean {
  return Boolean(
    process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.RAZORPAY_WEBHOOK_SECRET
  );
}

/**
 * The public key id, safe to embed in a page. Named explicitly so that
 * anything sending a Razorpay value to a client has to say out loud that
 * it's the publishable one.
 */
export function publishableKeyId(): string {
  return requireEnv("RAZORPAY_KEY_ID");
}

/**
 * Constant-time comparison of two hex digests.
 *
 * A plain `===` on an HMAC leaks, through timing, how many leading bytes
 * matched -- enough to forge a signature byte by byte given enough
 * attempts. `timingSafeEqual` removes that channel. It throws on
 * length mismatch, so lengths are checked first.
 */
function safeCompareHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies the signature Razorpay's client handler returns after a payment.
 *
 * Razorpay signs `{razorpay_order_id}|{razorpay_payment_id}` with the API
 * key secret. A valid signature proves the values genuinely came from
 * Razorpay rather than a forged callback.
 *
 * IMPORTANT: passing this check alone is NOT sufficient to mark an order
 * paid -- it proves authenticity, not that the payment was actually
 * captured for the right amount. The order is only marked paid after the
 * server independently confirms status and amount (see verifyAndRecordPayment
 * in src/lib/payments/service.ts), or after a verified webhook.
 */
export function verifyPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  signature: string;
}): boolean {
  const expected = createHmac("sha256", requireEnv("RAZORPAY_KEY_SECRET"))
    .update(`${params.razorpayOrderId}|${params.razorpayPaymentId}`)
    .digest("hex");
  return safeCompareHex(expected, params.signature);
}

/**
 * Verifies an inbound webhook.
 *
 * Signed with the *webhook* secret (a different secret from the API key)
 * over the EXACT raw request body. The raw string matters: re-serializing
 * parsed JSON can reorder keys or change spacing and will produce a
 * different digest, so callers must pass the untouched body text.
 */
export function verifyWebhookSignature(rawBody: string, signature: string): boolean {
  const expected = createHmac("sha256", requireEnv("RAZORPAY_WEBHOOK_SECRET"))
    .update(rawBody)
    .digest("hex");
  return safeCompareHex(expected, signature);
}

interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

function authHeader(): string {
  const token = Buffer.from(
    `${requireEnv("RAZORPAY_KEY_ID")}:${requireEnv("RAZORPAY_KEY_SECRET")}`
  ).toString("base64");
  return `Basic ${token}`;
}

/**
 * Creates a Razorpay order for `amountCents`.
 *
 * The amount comes from our own order row, never from the client. Razorpay
 * works in the smallest currency unit, which is the same convention used
 * throughout this schema, so no conversion is needed -- and no float ever
 * enters the calculation.
 */
export async function createRazorpayOrder(params: {
  amountCents: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderResponse> {
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: params.amountCents,
      currency: params.currency,
      receipt: params.receipt,
      notes: params.notes,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Razorpay order creation failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as RazorpayOrderResponse;
}

interface RazorpayPaymentResponse {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string; // "captured" | "authorized" | "failed" | ...
}

/**
 * Fetches a payment straight from Razorpay.
 *
 * This is the independent confirmation referenced above: rather than
 * trusting what the browser reported, the server asks the provider what
 * actually happened, and the caller compares status and amount against the
 * order before marking anything paid.
 */
export async function fetchRazorpayPayment(
  paymentId: string
): Promise<RazorpayPaymentResponse> {
  const res = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Razorpay payment lookup failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as RazorpayPaymentResponse;
}

/** Issues a refund. `amountCents` omitted means a full refund. */
export async function createRazorpayRefund(params: {
  paymentId: string;
  amountCents?: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; status: string }> {
  const res = await fetch(
    `https://api.razorpay.com/v1/payments/${params.paymentId}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: authHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...(params.amountCents != null ? { amount: params.amountCents } : {}),
        notes: params.notes,
      }),
    }
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Razorpay refund failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as { id: string; amount: number; status: string };
}
