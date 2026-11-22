import { isUniqueViolation } from "@/lib/db/errors";
import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, db, type Tx } from "@/db/client";
import {
  payments,
  refunds,
  webhookEvents,
  orders,
  orderStatusEvents,
  tables,
  type PaymentProvider,
  type Role,
} from "@/db/schema";
import {
  createRazorpayOrder,
  fetchRazorpayPayment,
  createRazorpayRefund,
  verifyPaymentSignature,
  isRazorpayConfigured,
  PaymentsNotConfiguredError,
  SignatureVerificationError,
} from "@/lib/payments/razorpay";
import { publish } from "@/lib/realtime/bus";
import { tableStatusForOrderStatus } from "@/lib/orders/stateMachine";

export class OrderNotPayableError extends Error {
  constructor(status: string) {
    super(`An order that is already ${status.toLowerCase()} can't be paid for`);
    this.name = "OrderNotPayableError";
  }
}

export class PaymentAmountMismatchError extends Error {
  constructor() {
    super("The payment amount does not match the order total");
    this.name = "PaymentAmountMismatchError";
  }
}

export class PaymentNotCapturedError extends Error {
  constructor(status: string) {
    super(`The payment is not captured (provider reports: ${status})`);
    this.name = "PaymentNotCapturedError";
  }
}

export class PaymentNotFoundError extends Error {
  constructor() {
    super("Payment not found");
    this.name = "PaymentNotFoundError";
  }
}

export { PaymentsNotConfiguredError, SignatureVerificationError };

/** Statuses from which an order can still be paid for. */
const PAYABLE_STATUSES = new Set(["PENDING", "CONFIRMED"]);

/**
 * Marks an order paid and records the status event, table status and
 * realtime notification -- the shared tail of every successful payment
 * path (client-verified and webhook alike), so the two can never drift.
 *
 * Idempotent by design: if the order is already PAID this returns without
 * writing anything, which is what makes duplicate webhook delivery safe.
 */
async function markOrderPaid(
  tx: Tx,
  restaurantId: string,
  orderId: string
): Promise<void> {
  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
    .limit(1);
  if (!order) return;

  // Already settled -- nothing to do. This is the idempotency guard.
  if (order.paymentStatus === "PAID") return;

  await tx
    .update(orders)
    .set({ status: "PAID", paymentStatus: "PAID", updatedAt: new Date() })
    .where(eq(orders.id, orderId));

  await tx.insert(orderStatusEvents).values({
    id: createId(),
    restaurantId,
    orderId,
    fromStatus: order.status,
    toStatus: "PAID",
    actorUserId: null, // the payment provider, not a staff member
    note: "Payment verified",
  });

  const tableStatus = tableStatusForOrderStatus("PAID");
  if (tableStatus) {
    await tx
      .update(tables)
      .set({ status: tableStatus, updatedAt: new Date() })
      .where(and(eq(tables.id, order.tableId), eq(tables.restaurantId, restaurantId)));
  }

  await publish(tx, { type: "order.updated", restaurantId, orderId, status: "PAID" });
}

export interface PaymentIntent {
  paymentId: string;
  providerOrderId: string;
  amountCents: number;
  currency: string;
  keyId: string;
}

/**
 * Step 1 of the flow: create a provider order for an existing order.
 *
 * The amount is read from our own order row. The client sends only the
 * tracking token identifying which order to pay for -- it cannot state an
 * amount, so it cannot influence one.
 */
export async function createPaymentIntent(
  trackingToken: string
): Promise<PaymentIntent> {
  if (!isRazorpayConfigured()) throw new PaymentsNotConfiguredError();

  // Resolve the order via the same read-only tracking carve-out the guest
  // tracking page uses; the guest has no account, the token is the credential.
  const [order] = await withRlsContext({ lookupOrderToken: trackingToken }, (tx) =>
    tx.select().from(orders).where(eq(orders.trackingToken, trackingToken)).limit(1)
  );
  if (!order) throw new PaymentNotFoundError();
  if (!PAYABLE_STATUSES.has(order.status) || order.paymentStatus === "PAID") {
    throw new OrderNotPayableError(
      order.paymentStatus === "PAID" ? "paid" : order.status
    );
  }

  const providerOrder = await createRazorpayOrder({
    amountCents: order.totalCents,
    currency: "INR",
    receipt: order.id,
    notes: { orderNumber: order.orderNumber, restaurantId: order.restaurantId },
  });

  return withRlsContext({ restaurantId: order.restaurantId }, async (tx) => {
    const [payment] = await tx
      .insert(payments)
      .values({
        id: createId(),
        restaurantId: order.restaurantId,
        orderId: order.id,
        provider: "RAZORPAY",
        status: "CREATED",
        amountCents: order.totalCents,
        currency: "INR",
        providerOrderId: providerOrder.id,
      })
      .returning();
    if (!payment) throw new Error("Failed to record payment intent");

    return {
      paymentId: payment.id,
      providerOrderId: providerOrder.id,
      amountCents: order.totalCents,
      currency: "INR",
      // The publishable key only. The secret never reaches this object.
      keyId: process.env.RAZORPAY_KEY_ID!,
    };
  });
}

/**
 * Step 2: the browser reports a completed payment.
 *
 * Three independent checks must all pass before an order is marked paid:
 *   1. the HMAC signature is authentic (proves Razorpay produced these ids);
 *   2. the server fetches the payment FROM Razorpay and confirms it is
 *      actually captured -- a signature proves authenticity, not capture;
 *   3. the captured amount equals the order total we recorded.
 * A client claiming success proves nothing on its own; it only tells the
 * server where to look.
 */
export async function verifyAndRecordPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  signature: string;
}): Promise<{ orderId: string; alreadyPaid: boolean }> {
  if (!isRazorpayConfigured()) throw new PaymentsNotConfiguredError();

  if (
    !verifyPaymentSignature({
      razorpayOrderId: params.razorpayOrderId,
      razorpayPaymentId: params.razorpayPaymentId,
      signature: params.signature,
    })
  ) {
    throw new SignatureVerificationError();
  }

  // bypassRls: the provider order id is our only handle at this point, and
  // the tenant is what we're trying to discover. Read-only lookup of a
  // server-generated identifier -- never a client-chosen tenant.
  const [payment] = await withRlsContext({ bypassRls: true }, (tx) =>
    tx
      .select()
      .from(payments)
      .where(eq(payments.providerOrderId, params.razorpayOrderId))
      .limit(1)
  );
  if (!payment) throw new PaymentNotFoundError();

  if (payment.status === "AUTHORIZED") {
    return { orderId: payment.orderId, alreadyPaid: true };
  }

  const providerPayment = await fetchRazorpayPayment(params.razorpayPaymentId);

  if (providerPayment.status !== "captured") {
    throw new PaymentNotCapturedError(providerPayment.status);
  }
  if (providerPayment.amount !== payment.amountCents) {
    throw new PaymentAmountMismatchError();
  }

  return withRlsContext({ restaurantId: payment.restaurantId }, async (tx) => {
    await tx
      .update(payments)
      .set({
        status: "AUTHORIZED",
        providerPaymentId: params.razorpayPaymentId,
        providerSignature: params.signature,
        rawPayload: providerPayment as unknown as Record<string, unknown>,
        authorizedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id));

    await markOrderPaid(tx, payment.restaurantId, payment.orderId);
    return { orderId: payment.orderId, alreadyPaid: false };
  });
}

export interface WebhookResult {
  handled: boolean;
  duplicate: boolean;
  reason?: string;
}

/**
 * Processes an inbound Razorpay webhook. Assumes the caller has ALREADY
 * verified the signature against the raw body (the route does this before
 * parsing, since re-serialized JSON produces a different digest).
 *
 * Idempotency is layered:
 *   - the webhook_events unique index rejects a replayed event id outright;
 *   - markOrderPaid() is itself a no-op on an already-paid order;
 *   - payments.provider_payment_id is globally unique.
 * Any one of those would mostly do; together they mean a duplicate delivery
 * cannot double-pay an order even under a race.
 */
export async function handleRazorpayWebhook(params: {
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
}): Promise<WebhookResult> {
  // Record the delivery first. If this insert conflicts, the event has
  // already been seen and there is nothing further to do.
  try {
    await db.insert(webhookEvents).values({
      id: createId(),
      provider: "RAZORPAY",
      providerEventId: params.eventId,
      eventType: params.eventType,
      signatureValid: true,
      rawPayload: params.payload,
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { handled: false, duplicate: true, reason: "Already processed" };
    }
    throw err;
  }

  const entity = extractPaymentEntity(params.payload);
  if (!entity) {
    await markWebhookProcessed(params.eventId, "No payment entity in payload");
    return { handled: false, duplicate: false, reason: "No payment entity" };
  }

  const [payment] = await withRlsContext({ bypassRls: true }, (tx) =>
    tx
      .select()
      .from(payments)
      .where(eq(payments.providerOrderId, entity.orderId))
      .limit(1)
  );

  if (!payment) {
    // A webhook for something this deployment doesn't know about (a
    // different environment sharing one Razorpay account, say). Recorded
    // and acknowledged rather than retried forever.
    await markWebhookProcessed(params.eventId, "No matching payment");
    return { handled: false, duplicate: false, reason: "No matching payment" };
  }

  if (params.eventType === "payment.captured") {
    if (entity.amount !== payment.amountCents) {
      await markWebhookProcessed(params.eventId, "Amount mismatch");
      return { handled: false, duplicate: false, reason: "Amount mismatch" };
    }

    await withRlsContext({ restaurantId: payment.restaurantId }, async (tx) => {
      await tx
        .update(payments)
        .set({
          status: "AUTHORIZED",
          providerPaymentId: entity.paymentId,
          rawPayload: params.payload,
          authorizedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id));

      await markOrderPaid(tx, payment.restaurantId, payment.orderId);
    });

    await markWebhookProcessed(params.eventId);
    return { handled: true, duplicate: false };
  }

  if (params.eventType === "payment.failed") {
    await withRlsContext({ restaurantId: payment.restaurantId }, (tx) =>
      tx
        .update(payments)
        .set({
          status: "FAILED",
          providerPaymentId: entity.paymentId,
          failureReason: entity.errorDescription ?? "Payment failed",
          rawPayload: params.payload,
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id))
    );
    // The order deliberately stays PENDING, not cancelled: a failed attempt
    // is not an abandoned order, and the guest may simply retry.
    await markWebhookProcessed(params.eventId);
    return { handled: true, duplicate: false };
  }

  await markWebhookProcessed(params.eventId, `Unhandled event type: ${params.eventType}`);
  return { handled: false, duplicate: false, reason: "Unhandled event type" };
}

async function markWebhookProcessed(eventId: string, error?: string): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ processedAt: new Date(), processingError: error ?? null })
    .where(eq(webhookEvents.providerEventId, eventId));
}

/** Pulls the payment entity out of Razorpay's nested webhook envelope. */
function extractPaymentEntity(payload: Record<string, unknown>): {
  paymentId: string;
  orderId: string;
  amount: number;
  errorDescription?: string;
} | null {
  const entity = (payload as never as {
    payload?: { payment?: { entity?: Record<string, unknown> } };
  })?.payload?.payment?.entity;
  if (!entity) return null;

  const paymentId = entity.id;
  const orderId = entity.order_id;
  const amount = entity.amount;
  if (typeof paymentId !== "string" || typeof orderId !== "string" || typeof amount !== "number") {
    return null;
  }
  return {
    paymentId,
    orderId,
    amount,
    errorDescription:
      typeof entity.error_description === "string" ? entity.error_description : undefined,
  };
}

/**
 * Issues a refund against a captured payment. Staff-initiated, so unlike
 * the webhook path this one is attributed to a user.
 */
export async function refundPayment(params: {
  restaurantId: string;
  orderId: string;
  amountCents?: number;
  reason?: string;
  actor: { userId: string; role: Role };
}): Promise<{ refundId: string; amountCents: number }> {
  const [payment] = await withRlsContext({ restaurantId: params.restaurantId }, (tx) =>
    tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.orderId, params.orderId),
          eq(payments.restaurantId, params.restaurantId),
          eq(payments.status, "AUTHORIZED")
        )
      )
      .limit(1)
  );
  if (!payment) throw new PaymentNotFoundError();

  const amountCents = params.amountCents ?? payment.amountCents;
  if (amountCents <= 0 || amountCents > payment.amountCents) {
    throw new PaymentAmountMismatchError();
  }

  let providerRefundId: string | null = null;
  let rawPayload: Record<string, unknown> | null = null;

  if (payment.provider === "RAZORPAY" && payment.providerPaymentId) {
    const refund = await createRazorpayRefund({
      paymentId: payment.providerPaymentId,
      amountCents,
      notes: { orderId: params.orderId, reason: params.reason ?? "" },
    });
    providerRefundId = refund.id;
    rawPayload = refund as unknown as Record<string, unknown>;
  }

  return withRlsContext({ restaurantId: params.restaurantId }, async (tx) => {
    const [row] = await tx
      .insert(refunds)
      .values({
        id: createId(),
        restaurantId: params.restaurantId,
        paymentId: payment.id,
        amountCents,
        reason: params.reason ?? null,
        providerRefundId,
        actorUserId: params.actor.userId,
        rawPayload,
      })
      .returning();
    if (!row) throw new Error("Failed to record refund");

    // Only a full refund closes out the payment; a partial one leaves it
    // authorized so further partial refunds remain possible.
    if (amountCents === payment.amountCents) {
      await tx
        .update(payments)
        .set({ status: "REFUNDED", updatedAt: new Date() })
        .where(eq(payments.id, payment.id));
    }

    return { refundId: row.id, amountCents };
  });
}

/** Staff-side: the payment history for one order. */
export async function listPaymentsForOrder(restaurantId: string, orderId: string) {
  return withRlsContext({ restaurantId }, (tx) =>
    tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.restaurantId, restaurantId)))
  );
}

export type { PaymentProvider };
