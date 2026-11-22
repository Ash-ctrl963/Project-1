import { notFound } from "next/navigation";
import { getOrderByTrackingToken, OrderNotFoundError } from "@/lib/orders/service";
import { isRazorpayConfigured } from "@/lib/payments/razorpay";
import { OrderTracker } from "@/components/order/OrderTracker";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ trackingToken: string }>;
}

export default async function OrderTrackingPage({ params: paramsPromise }: Props) {
  const params = await paramsPromise;
  try {
    const { order, items, events } = await getOrderByTrackingToken(params.trackingToken);

    // Mirrors the trimmed shape of the tracking API: a guest sees their food
    // and its progress, not internal ids or which staff member did what.
    const initial = {
      order: {
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        subtotalCents: order.subtotalCents,
        taxCents: order.taxCents,
        discountCents: order.discountCents,
        totalCents: order.totalCents,
        couponCode: order.couponCode,
        placedAt: order.placedAt.toISOString(),
      },
      items: items.map((item) => ({
        name: item.nameSnapshot,
        variantName: item.variantNameSnapshot,
        addons: item.addons.map((a) => a.nameSnapshot),
        quantity: item.quantity,
        lineSubtotalCents: item.lineSubtotalCents,
        notes: item.notes,
      })),
      events: events.map((e) => ({ status: e.toStatus, at: e.createdAt.toISOString() })),
    };

    return (
      <main className="min-h-screen bg-paper">
        <OrderTracker
          trackingToken={params.trackingToken}
          initial={initial}
          // Computed server-side: with no credentials configured the page
          // offers pay-at-table rather than a button that would fail.
          paymentsEnabled={isRazorpayConfigured()}
        />
      </main>
    );
  } catch (err) {
    // An unknown or malformed token is simply "not found" -- never a hint
    // that some other order exists behind a different token.
    if (err instanceof OrderNotFoundError) notFound();
    throw err;
  }
}
