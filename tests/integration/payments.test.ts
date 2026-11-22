import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import { createVariant } from "@/lib/menu/variants";
import { placeOrder, getOrderById } from "@/lib/orders/service";
import { handleRazorpayWebhook, refundPayment } from "@/lib/payments/service";
import { withRlsContext, db } from "@/db/client";
import { payments, orders, webhookEvents, refunds } from "@/db/schema";

const KEY_SECRET = "test_key_secret_abcdef0123456789";
const WEBHOOK_SECRET = "test_webhook_secret_9876543210fedcba";

async function seedPlacedOrder() {
  const { user, restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: "Bistro One",
  });
  const { table, activeToken } = await createTable(restaurant.id, {
    branchId: branch.id,
    name: "T1",
  });
  const category = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: category.id,
    name: "Cappuccino",
    priceCents: 18000,
  } as never);
  const variant = await createVariant(restaurant.id, item.id, {
    name: "Large",
    priceCents: 22000,
  });
  const order = await placeOrder(restaurant.slug, {
    tableToken: activeToken!.token,
    items: [{ menuItemId: item.id, variantId: variant.id, addonIds: [], quantity: 1 }],
  });
  return { user, restaurant, table, order };
}

/**
 * Inserts the payment row that createPaymentIntent() would have written,
 * without calling Razorpay's live API. The webhook logic under test starts
 * from an existing payment row, so this is the real precondition, not a
 * stub of the thing being tested.
 */
async function seedPaymentIntent(
  restaurantId: string,
  orderId: string,
  amountCents: number,
  providerOrderId: string
) {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [row] = await tx
      .insert(payments)
      .values({
        id: createId(),
        restaurantId,
        orderId,
        provider: "RAZORPAY",
        status: "CREATED",
        amountCents,
        currency: "INR",
        providerOrderId,
      })
      .returning();
    return row!;
  });
}

function capturedPayload(providerOrderId: string, paymentId: string, amount: number) {
  return {
    event: "payment.captured",
    payload: {
      payment: {
        entity: { id: paymentId, order_id: providerOrderId, amount, status: "captured" },
      },
    },
  } as Record<string, unknown>;
}

describe("razorpay webhook handling", () => {
  beforeEach(async () => {
    await resetDatabase();
    await db.delete(webhookEvents);
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  });

  afterEach(async () => {
    await db.delete(webhookEvents);
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  it("marks an order paid on payment.captured", async () => {
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");

    const result = await handleRazorpayWebhook({
      eventId: "evt_1",
      eventType: "payment.captured",
      payload: capturedPayload("order_RZP_1", "pay_1", s.order.totalCents),
    });

    expect(result.handled).toBe(true);
    expect(result.duplicate).toBe(false);

    const { order } = await getOrderById(s.restaurant.id, s.order.id);
    expect(order.status).toBe("PAID");
    expect(order.paymentStatus).toBe("PAID");
  });

  it("is idempotent — a replayed event id changes nothing", async () => {
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");
    const payload = capturedPayload("order_RZP_1", "pay_1", s.order.totalCents);

    const firstResult = await handleRazorpayWebhook({
      eventId: "evt_dup",
      eventType: "payment.captured",
      payload,
    });
    const secondResult = await handleRazorpayWebhook({
      eventId: "evt_dup",
      eventType: "payment.captured",
      payload,
    });

    expect(firstResult.handled).toBe(true);
    expect(secondResult.duplicate).toBe(true);
    expect(secondResult.handled).toBe(false);

    // Exactly one status event for the payment, not two.
    const { events } = await getOrderById(s.restaurant.id, s.order.id);
    expect(events.filter((e) => e.toStatus === "PAID")).toHaveLength(1);
  });

  it("does not double-pay when the same payment arrives under two event ids", async () => {
    // Razorpay can legitimately deliver the same capture more than once
    // with different event ids; the order-level guard must still hold.
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");
    const payload = capturedPayload("order_RZP_1", "pay_1", s.order.totalCents);

    await handleRazorpayWebhook({ eventId: "evt_a", eventType: "payment.captured", payload });
    await handleRazorpayWebhook({ eventId: "evt_b", eventType: "payment.captured", payload });

    const { events } = await getOrderById(s.restaurant.id, s.order.id);
    expect(events.filter((e) => e.toStatus === "PAID")).toHaveLength(1);
  });

  it("refuses to mark an order paid when the amount doesn't match", async () => {
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");

    // A capture for ₹1 against a ₹220 order must never settle it.
    const result = await handleRazorpayWebhook({
      eventId: "evt_short",
      eventType: "payment.captured",
      payload: capturedPayload("order_RZP_1", "pay_short", 100),
    });

    expect(result.handled).toBe(false);
    expect(result.reason).toBe("Amount mismatch");

    const { order } = await getOrderById(s.restaurant.id, s.order.id);
    expect(order.paymentStatus).toBe("UNPAID");
    expect(order.status).toBe("PENDING");
  });

  it("records a failed payment without cancelling the order", async () => {
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");

    await handleRazorpayWebhook({
      eventId: "evt_fail",
      eventType: "payment.failed",
      payload: {
        event: "payment.failed",
        payload: {
          payment: {
            entity: {
              id: "pay_failed",
              order_id: "order_RZP_1",
              amount: s.order.totalCents,
              error_description: "Card declined",
            },
          },
        },
      },
    });

    // The guest can still retry -- a failed attempt isn't an abandoned order.
    const { order } = await getOrderById(s.restaurant.id, s.order.id);
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("UNPAID");

    const [row] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(payments).where(eq(payments.orderId, s.order.id))
    );
    expect(row!.status).toBe("FAILED");
    expect(row!.failureReason).toBe("Card declined");
  });

  it("acknowledges a webhook for an unknown provider order instead of failing", async () => {
    const result = await handleRazorpayWebhook({
      eventId: "evt_unknown",
      eventType: "payment.captured",
      payload: capturedPayload("order_FROM_ANOTHER_ENV", "pay_x", 5000),
    });
    expect(result.handled).toBe(false);
    expect(result.reason).toBe("No matching payment");
  });

  it("acknowledges an event type it doesn't handle", async () => {
    const result = await handleRazorpayWebhook({
      eventId: "evt_other",
      eventType: "refund.created",
      payload: capturedPayload("order_RZP_1", "pay_1", 1000),
    });
    expect(result.handled).toBe(false);
  });

  it("records every delivery, including ones it can't act on", async () => {
    await handleRazorpayWebhook({
      eventId: "evt_logged",
      eventType: "payment.captured",
      payload: capturedPayload("order_NOPE", "pay_x", 1000),
    });
    const rows = await db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.providerEventId, "evt_logged"));
    expect(rows).toHaveLength(1);
    expect(first(rows).signatureValid).toBe(true);
    expect(first(rows).processedAt).not.toBeNull();
  });
});

describe("refunds", () => {
  beforeEach(async () => {
    await resetDatabase();
    await db.delete(webhookEvents);
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
  });

  afterEach(async () => {
    await db.delete(webhookEvents);
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  });

  async function seedPaidOrder() {
    const s = await seedPlacedOrder();
    await seedPaymentIntent(s.restaurant.id, s.order.id, s.order.totalCents, "order_RZP_1");
    await handleRazorpayWebhook({
      eventId: "evt_paid",
      eventType: "payment.captured",
      payload: capturedPayload("order_RZP_1", "pay_1", s.order.totalCents),
    });
    return s;
  }

  it("records a full refund and closes out the payment", async () => {
    const s = await seedPaidOrder();

    // MANUAL provider path: no live Razorpay call, so the provider branch is
    // skipped and only our own bookkeeping runs. Flip the row to MANUAL to
    // exercise that without hitting the network.
    await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.update(payments).set({ provider: "MANUAL" }).where(eq(payments.orderId, s.order.id))
    );

    const result = await refundPayment({
      restaurantId: s.restaurant.id,
      orderId: s.order.id,
      reason: "Guest complaint",
      actor: { userId: s.user.id, role: "RESTAURANT_OWNER" },
    });

    expect(result.amountCents).toBe(s.order.totalCents);

    const [payment] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(payments).where(eq(payments.orderId, s.order.id))
    );
    expect(payment!.status).toBe("REFUNDED");

    const rows = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(refunds).where(eq(refunds.paymentId, payment!.id))
    );
    expect(rows).toHaveLength(1);
    expect(first(rows).actorUserId).toBe(s.user.id);
  });

  it("leaves the payment authorized after a partial refund", async () => {
    const s = await seedPaidOrder();
    await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.update(payments).set({ provider: "MANUAL" }).where(eq(payments.orderId, s.order.id))
    );

    await refundPayment({
      restaurantId: s.restaurant.id,
      orderId: s.order.id,
      amountCents: 5000,
      actor: { userId: s.user.id, role: "RESTAURANT_OWNER" },
    });

    const [payment] = await withRlsContext({ restaurantId: s.restaurant.id }, (tx) =>
      tx.select().from(payments).where(eq(payments.orderId, s.order.id))
    );
    // Still authorized, so further partial refunds remain possible.
    expect(payment!.status).toBe("AUTHORIZED");
  });

  it("refuses to refund more than was paid", async () => {
    const s = await seedPaidOrder();
    await expect(
      refundPayment({
        restaurantId: s.restaurant.id,
        orderId: s.order.id,
        amountCents: s.order.totalCents + 1,
        actor: { userId: s.user.id, role: "RESTAURANT_OWNER" },
      })
    ).rejects.toThrow();
  });
});

describe("payment tenant isolation", () => {
  beforeEach(async () => {
    await resetDatabase();
    await db.delete(webhookEvents);
  });
  afterEach(async () => {
    await db.delete(webhookEvents);
  });

  it("RLS hides another restaurant's payments even with no WHERE clause", async () => {
    const a = await seedPlacedOrder();
    const { restaurant: restaurantB, branch: branchB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    const { activeToken: tokenB } = await createTable(restaurantB.id, {
      branchId: branchB.id,
      name: "T1",
    });
    const categoryB = await createCategory(restaurantB.id, { name: "Coffee" });
    const { item: itemB } = await createMenuItem(restaurantB.id, {
      categoryId: categoryB.id,
      name: "Latte",
      priceCents: 15000,
    } as never);
    const orderB = await placeOrder(restaurantB.slug, {
      tableToken: tokenB!.token,
      items: [{ menuItemId: itemB.id, addonIds: [], quantity: 1 }],
    });

    await seedPaymentIntent(a.restaurant.id, a.order.id, a.order.totalCents, "order_A");
    await seedPaymentIntent(restaurantB.id, orderB.id, orderB.totalCents, "order_B");

    const visible = await withRlsContext({ restaurantId: a.restaurant.id }, (tx) =>
      tx.select().from(payments)
    );
    expect(visible).toHaveLength(1);
    expect(first(visible).restaurantId).toBe(a.restaurant.id);
  });
});
