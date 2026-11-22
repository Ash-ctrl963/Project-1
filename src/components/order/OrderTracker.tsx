"use client";

import { StaffRequestButton } from "@/components/order/StaffRequestButton";
import { useEffect, useState, useCallback, useRef } from "react";

interface TrackedOrder {
  order: {
    orderNumber: string;
    status: string;
    paymentStatus: string;
    subtotalCents: number;
    taxCents: number;
    discountCents: number;
    totalCents: number;
    couponCode: string | null;
    placedAt: string;
  };
  items: {
    name: string;
    variantName: string | null;
    addons: string[];
    quantity: number;
    lineSubtotalCents: number;
    notes: string | null;
  }[];
  events: { status: string; at: string }[];
}

function rupees(cents: number): string {
  return `₹${(cents / 100).toFixed(2)}`;
}

/** Loads Razorpay's checkout script once, on demand. */
function loadRazorpayScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const existing = document.querySelector<HTMLScriptElement>("script[data-razorpay]");
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("script failed")));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.dataset.razorpay = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("script failed"));
    document.body.appendChild(script);
  });
}

// The guest-facing happy path, in order. Cancelled/refunded orders are
// handled separately below rather than shoehorned into this progression.
const STEPS: { status: string; label: string }[] = [
  { status: "PENDING", label: "Order received" },
  { status: "CONFIRMED", label: "Confirmed by the kitchen" },
  { status: "PREPARING", label: "Being prepared" },
  { status: "READY", label: "Ready" },
  { status: "SERVED", label: "Served" },
  { status: "COMPLETED", label: "Completed" },
];

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

export function OrderTracker({
  trackingToken,
  initial,
  paymentsEnabled,
}: {
  trackingToken: string;
  initial: TrackedOrder;
  paymentsEnabled: boolean;
}) {
  const [data, setData] = useState<TrackedOrder>(initial);
  const [stale, setStale] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/order/track/${trackingToken}`, { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      setData(body.data);
      setStale(false);
    } catch {
      setStale(true);
    }
  }, [trackingToken]);

  // Arriving from checkout with ?pay=1 opens the payment sheet once, then
  // drops the param so a reload doesn't re-trigger it. Only fires for an
  // unpaid order with payments configured; the server still creates the
  // amount and verifies capture, exactly as for the manual button.
  const autoPayTried = useRef(false);
  useEffect(() => {
    if (autoPayTried.current) return;
    autoPayTried.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("pay") !== "1") return;
    window.history.replaceState(null, "", window.location.pathname);
    if (paymentsEnabled && data.order.paymentStatus === "UNPAID") void payNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Deliberately polling rather than subscribing to the SSE stream: that
    // stream is authenticated and scoped to a restaurant's staff, and
    // exposing a guest-facing variant would mean broadcasting one table's
    // activity to every device holding any tracking token for that
    // restaurant. Polling one endpoint that returns only this order keeps
    // a guest's view strictly their own. 10s is well inside the time it
    // takes a kitchen to change a status.
    const id = setInterval(refresh, 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  /**
   * Opens Razorpay checkout. The amount is never passed from here -- the
   * server creates the provider order from the stored order total, and the
   * server independently verifies capture afterwards. This handler only
   * reports what the browser saw; it cannot cause an order to be marked
   * paid on its own.
   */
  async function payNow() {
    setPayError(null);
    setPaying(true);
    try {
      const res = await fetch("/api/payments/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackingToken }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPayError(body?.error?.message ?? "Could not start the payment");
        return;
      }
      const intent = body.data.intent as {
        providerOrderId: string;
        amountCents: number;
        currency: string;
        keyId: string;
      };

      await loadRazorpayScript();
      if (!window.Razorpay) {
        setPayError("Could not load the payment window. Please pay at the table.");
        return;
      }

      const checkout = new window.Razorpay({
        key: intent.keyId,
        amount: intent.amountCents,
        currency: intent.currency,
        order_id: intent.providerOrderId,
        name: "Order payment",
        description: `Order #${data.order.orderNumber}`,
        handler: async (response: Record<string, string>) => {
          // Reported to the server for verification, not trusted as-is.
          const verify = await fetch("/api/payments/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            }),
          });
          if (!verify.ok) {
            // The webhook is authoritative and may still settle this, so
            // this is phrased as "checking", not "failed".
            setPayError("We're confirming your payment. This page will update shortly.");
            await refresh();
            return;
          }
          // Payment verified server-side -> thank-you page -> review.
          window.location.href = `/order/track/${trackingToken}/thanks`;
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      checkout.open();
    } catch {
      setPayError("Could not reach the server — check your connection");
    } finally {
      setPaying(false);
    }
  }

  const { order, items, events } = data;
  const isCancelled = order.status === "CANCELLED" || order.status === "REFUNDED";
  const reachedAt = new Map(events.map((e) => [e.status, e.at]));
  const currentIndex = STEPS.findIndex((s) => s.status === order.status);

  return (
    <div className="mx-auto max-w-lg px-6 py-10 font-sans text-ink">
      <p className="text-sm text-slate">Order</p>
      <h1 className="mb-1 font-display text-3xl">#{order.orderNumber}</h1>
      <p className="mb-8 text-sm text-slate">
        {isCancelled
          ? `This order was ${order.status.toLowerCase()}.`
          : "We'll update this page as your order progresses."}
        {!isCancelled && stale && " (reconnecting…)"}
      </p>

      {isCancelled ? (
        <div className="mb-8 rounded-lg border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          Please speak to a member of staff if you weren't expecting this.
        </div>
      ) : (
        <ol className="mb-8 space-y-3">
          {STEPS.map((step, i) => {
            const done = currentIndex >= 0 && i <= currentIndex;
            const at = reachedAt.get(step.status);
            return (
              <li key={step.status} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-xs ${
                    done
                      ? "border-accent bg-accent text-white"
                      : "border-line bg-white text-transparent"
                  }`}
                >
                  ✓
                </span>
                <span className={done ? "text-ink" : "text-slate-light"}>
                  {step.label}
                  {at && (
                    <span className="ml-2 text-xs text-slate-light">
                      {new Date(at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  )}
                  <span className="sr-only">{done ? " — done" : " — not yet"}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <div className="rounded-lg border border-line bg-white p-4">
        <p className="mb-3 text-sm font-medium">Your order</p>
        <ul className="mb-3 space-y-1 text-sm">
          {items.map((item, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>
                <span className="text-slate">{item.quantity}×</span> {item.name}
                {item.variantName && <span className="text-slate"> ({item.variantName})</span>}
                {item.addons.length > 0 && (
                  <span className="text-slate"> + {item.addons.join(", ")}</span>
                )}
              </span>
              <span className="shrink-0">{rupees(item.lineSubtotalCents)}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-1 border-t border-line pt-3 text-sm text-slate">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{rupees(order.subtotalCents)}</span>
          </div>
          {order.discountCents > 0 && (
            <div className="flex justify-between text-accent-deep">
              <span>Discount {order.couponCode ? `(${order.couponCode})` : ""}</span>
              <span>-{rupees(order.discountCents)}</span>
            </div>
          )}
          {order.taxCents > 0 && (
            <div className="flex justify-between">
              <span>Tax</span>
              <span>{rupees(order.taxCents)}</span>
            </div>
          )}
          <div className="flex justify-between pt-1 text-base font-medium text-ink">
            <span>Total</span>
            <span>{rupees(order.totalCents)}</span>
          </div>
          {order.paymentStatus === "UNPAID" && !isCancelled && (
            <div className="pt-3">
              {paymentsEnabled ? (
                <>
                  <button
                    onClick={payNow}
                    disabled={paying}
                    className="w-full rounded-md bg-accent py-3 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {paying ? "Opening payment…" : `Pay ${rupees(order.totalCents)} now`}
                  </button>
                  {payError && (
                    <p role="alert" className="mt-2 text-xs text-danger">
                      {payError}
                    </p>
                  )}
                  <p className="mt-2 text-center text-xs text-slate-light">
                    Or pay at the table if you prefer.
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-light">
                  Pay at the table when you&rsquo;re ready.
                </p>
              )}
            </div>
          )}
          {order.paymentStatus === "PAID" && (
            <p className="pt-2 text-xs text-accent-deep">Paid — thank you.</p>
          )}
          {!isCancelled &&
            (order.paymentStatus === "PAID" ||
              order.status === "SERVED" ||
              order.status === "COMPLETED") && (
              <a
                href={`/order/track/${trackingToken}/thanks`}
                className="mt-3 block rounded-md border border-line py-2 text-center text-sm text-ink hover:border-accent"
              >
                How was your visit? Leave a review
              </a>
            )}
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-slate-light">
        Keep this page bookmarked to check on your order.
      </p>
      <StaffRequestButton source={{ kind: "tracking", trackingToken }} />
    </div>
  );
}
