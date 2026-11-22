import { getOrderByTrackingToken, OrderNotFoundError } from "@/lib/orders/service";
import { trackingTokenSchema } from "@/lib/validation/orders";
import { apiError, apiSuccess } from "@/lib/http";

interface Params {
  params: Promise<{ trackingToken: string }>;
}

/**
 * Public, unauthenticated: a guest following their own order.
 *
 * The tracking token issued at checkout is the only credential -- the same
 * shape as Phase 2's table tokens, and backed by a read-only RLS carve-out
 * (drizzle/0010_rls_orders.sql) that can surface at most the one matching
 * order.
 *
 * The response is deliberately trimmed: a guest gets what they need to
 * follow their food, not internal ids, staff attribution, or the token
 * itself echoed back.
 */
export async function GET(_request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const parsed = trackingTokenSchema.safeParse(params.trackingToken);
  // A malformed token and an unknown one give the same 404, so this can't be
  // used to probe which token shapes exist.
  if (!parsed.success) return apiError(404, "Order not found");

  try {
    const { order, items, events } = await getOrderByTrackingToken(parsed.data);

    return apiSuccess({
      order: {
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        subtotalCents: order.subtotalCents,
        taxCents: order.taxCents,
        discountCents: order.discountCents,
        totalCents: order.totalCents,
        couponCode: order.couponCode,
        placedAt: order.placedAt,
      },
      items: items.map((item) => ({
        name: item.nameSnapshot,
        variantName: item.variantNameSnapshot,
        addons: item.addons.map((a) => a.nameSnapshot),
        quantity: item.quantity,
        lineSubtotalCents: item.lineSubtotalCents,
        notes: item.notes,
      })),
      // Timeline of what's happened, without exposing which staff member
      // did what -- that's internal.
      events: events.map((e) => ({ status: e.toStatus, at: e.createdAt })),
    });
  } catch (err) {
    if (err instanceof OrderNotFoundError) return apiError(404, "Order not found");
    console.error("Order tracking lookup failed:", err);
    return apiError(500, "Something went wrong while loading your order");
  }
}
