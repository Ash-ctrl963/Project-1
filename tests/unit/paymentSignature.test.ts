import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import {
  verifyPaymentSignature,
  verifyWebhookSignature,
  isRazorpayConfigured,
  publishableKeyId,
  PaymentsNotConfiguredError,
} from "@/lib/payments/razorpay";

const KEY_SECRET = "test_key_secret_abcdef0123456789";
const WEBHOOK_SECRET = "test_webhook_secret_9876543210fedcba";

function signPayment(orderId: string, paymentId: string, secret = KEY_SECRET): string {
  return createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
}

function signWebhook(body: string, secret = WEBHOOK_SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

describe("payment signature verification", () => {
  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  });

  afterEach(() => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it("accepts a genuine signature", () => {
    const signature = signPayment("order_ABC", "pay_XYZ");
    expect(
      verifyPaymentSignature({
        razorpayOrderId: "order_ABC",
        razorpayPaymentId: "pay_XYZ",
        signature,
      })
    ).toBe(true);
  });

  it("rejects a signature made with the wrong secret", () => {
    const forged = signPayment("order_ABC", "pay_XYZ", "attacker_guessed_secret");
    expect(
      verifyPaymentSignature({
        razorpayOrderId: "order_ABC",
        razorpayPaymentId: "pay_XYZ",
        signature: forged,
      })
    ).toBe(false);
  });

  it("rejects a valid signature replayed against a different order", () => {
    // The signature covers both ids, so one order's signature can't be
    // reused to claim a different order was paid.
    const signature = signPayment("order_ABC", "pay_XYZ");
    expect(
      verifyPaymentSignature({
        razorpayOrderId: "order_DIFFERENT",
        razorpayPaymentId: "pay_XYZ",
        signature,
      })
    ).toBe(false);
  });

  it("rejects a valid signature replayed with a different payment id", () => {
    const signature = signPayment("order_ABC", "pay_XYZ");
    expect(
      verifyPaymentSignature({
        razorpayOrderId: "order_ABC",
        razorpayPaymentId: "pay_SOMETHING_ELSE",
        signature,
      })
    ).toBe(false);
  });

  it("rejects empty and malformed signatures", () => {
    for (const signature of ["", "not-hex", "0".repeat(64)]) {
      expect(
        verifyPaymentSignature({
          razorpayOrderId: "order_ABC",
          razorpayPaymentId: "pay_XYZ",
          signature,
        })
      ).toBe(false);
    }
  });
});

describe("webhook signature verification", () => {
  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  });

  afterEach(() => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it("accepts a genuine webhook body", () => {
    const body = JSON.stringify({ event: "payment.captured", payload: {} });
    expect(verifyWebhookSignature(body, signWebhook(body))).toBe(true);
  });

  it("rejects a body that was altered after signing", () => {
    const body = JSON.stringify({ event: "payment.captured", amount: 100 });
    const signature = signWebhook(body);
    const tampered = JSON.stringify({ event: "payment.captured", amount: 999999 });
    expect(verifyWebhookSignature(tampered, signature)).toBe(false);
  });

  it("is byte-exact — even whitespace changes invalidate it", () => {
    // This is exactly why the route verifies the raw body before parsing:
    // re-serialized JSON would not match.
    const body = '{"event":"payment.captured"}';
    const signature = signWebhook(body);
    expect(verifyWebhookSignature('{ "event": "payment.captured" }', signature)).toBe(false);
  });

  it("does not accept the API key secret in place of the webhook secret", () => {
    // The two secrets are distinct; signing with the wrong one must fail.
    const body = JSON.stringify({ event: "payment.captured" });
    expect(verifyWebhookSignature(body, signWebhook(body, KEY_SECRET))).toBe(false);
  });
});

describe("payments configuration", () => {
  afterEach(() => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it("reports unconfigured when secrets are absent", () => {
    expect(isRazorpayConfigured()).toBe(false);
  });

  it("reports unconfigured when only the public key is present", () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    expect(isRazorpayConfigured()).toBe(false);
  });

  it("throws rather than returning an empty key when unconfigured", () => {
    expect(() => publishableKeyId()).toThrow(PaymentsNotConfiguredError);
  });

  it("exposes only the publishable key id", () => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const exposed = publishableKeyId();
    expect(exposed).toBe("rzp_test_key_id");
    expect(exposed).not.toContain(KEY_SECRET);
    expect(exposed).not.toContain(WEBHOOK_SECRET);
  });
});
