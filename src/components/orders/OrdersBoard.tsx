"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { Role, OrderStatus } from "@/db/schema";
import { nextStatuses, roleMayTransitionTo } from "@/lib/orders/stateMachine";

interface OrderAddon {
  id: string;
  nameSnapshot: string;
  priceCents: number;
}

interface OrderItem {
  id: string;
  nameSnapshot: string;
  variantNameSnapshot: string | null;
  quantity: number;
  lineSubtotalCents: number;
  notes: string | null;
  addons: OrderAddon[];
}

interface OrderRow {
  order: {
    id: string;
    orderNumber: string;
    tableId: string;
    status: OrderStatus;
    paymentStatus: string;
    subtotalCents: number;
    taxCents: number;
    discountCents: number;
    totalCents: number;
    couponCode: string | null;
    customerName: string | null;
    notes: string | null;
    placedAt: string | Date;
  };
  items: OrderItem[];
}

function rupees(cents: number): string {
  return `₹${(cents / 100).toFixed(2)}`;
}

function timeAgo(value: string | Date): string {
  const then = new Date(value).getTime();
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

const STATUS_STYLES: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-900",
  PAID: "bg-accent-dim text-accent-deep",
  CONFIRMED: "bg-accent-dim text-accent-deep",
  PREPARING: "bg-blue-100 text-blue-900",
  READY: "bg-green-100 text-green-900",
  SERVED: "bg-line text-slate",
  COMPLETED: "bg-line text-slate",
  CANCELLED: "bg-danger/10 text-danger",
  REFUNDED: "bg-danger/10 text-danger",
};

// Orders still needing attention are shown by default; finished ones are
// noise on a busy service, so they're behind a toggle.
const ACTIVE_STATUSES: OrderStatus[] = [
  "PENDING",
  "PAID",
  "CONFIRMED",
  "PREPARING",
  "READY",
  "SERVED",
];

export function OrdersBoard({
  initialOrders,
  role,
  tableNames,
}: {
  initialOrders: OrderRow[];
  role: Role;
  tableNames: Record<string, string>;
}) {
  const [orders, setOrders] = useState<OrderRow[]>(initialOrders);
  const [showFinished, setShowFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Refetches the whole list. The SSE stream is treated purely as a change
   * *signal*, never as the source of truth -- NOTIFY doesn't persist events
   * for a disconnected listener (see src/lib/realtime/bus.ts), so anything
   * missed while offline is picked up by this refetch on reconnect.
   */
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/orders", { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      setOrders(body.data.orders);
    } catch {
      // Transient failure; the next event or reconnect will retry.
    }
  }, []);

  useEffect(() => {
    const source = new EventSource("/api/orders/stream");

    source.addEventListener("ready", () => setConnected(true));

    // Coalesce bursts: a busy service can fire several events at once and
    // there's no value in three refetches landing in the same second.
    const scheduleRefresh = () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(refresh, 150);
    };

    source.addEventListener("order.created", scheduleRefresh);
    source.addEventListener("order.updated", scheduleRefresh);

    source.onerror = () => {
      // EventSource reconnects on its own; reflect the gap in the UI so
      // staff know whether they're looking at live data.
      setConnected(false);
    };

    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      source.close();
    };
  }, [refresh]);

  async function changeStatus(orderId: string, status: OrderStatus) {
    setError(null);
    setBusyId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error?.message ?? "Couldn't update that order");
        return;
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  const visible = orders.filter((row) =>
    showFinished ? true : ACTIVE_STATUSES.includes(row.order.status)
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-sans text-sm text-slate">
          <span
            aria-hidden="true"
            className={`inline-block h-2 w-2 rounded-full ${
              connected ? "bg-accent" : "bg-slate-light"
            }`}
          />
          <span role="status">
            {connected ? "Live — new orders appear automatically" : "Reconnecting…"}
          </span>
        </div>
        <label className="flex items-center gap-2 font-sans text-sm text-slate">
          <input
            type="checkbox"
            checked={showFinished}
            onChange={(e) => setShowFinished(e.target.checked)}
          />
          Show completed & cancelled
        </label>
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {visible.length === 0 && (
        <p className="rounded-lg border border-line bg-white p-6 font-sans text-sm text-slate">
          No {showFinished ? "" : "active "}orders right now.
        </p>
      )}

      <div className="space-y-3">
        {visible.map(({ order, items }) => {
          // The same state machine the server enforces decides what's
          // offered here, so the UI can't suggest a move the API will reject.
          const options = nextStatuses(order.status).filter((s) =>
            roleMayTransitionTo(role, s)
          );

          return (
            <article key={order.id} className="rounded-lg border border-line bg-white p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-sans text-base font-medium text-ink">
                    #{order.orderNumber}
                    <span className="ml-2 font-normal text-slate">
                      {tableNames[order.tableId] ?? "Table"}
                    </span>
                    <span
                      className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                        STATUS_STYLES[order.status] ?? "bg-line text-slate"
                      }`}
                    >
                      {order.status}
                    </span>
                    {order.paymentStatus === "UNPAID" && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                        Unpaid
                      </span>
                    )}
                  </p>
                  <p className="font-sans text-xs text-slate-light">
                    {timeAgo(order.placedAt)}
                    {order.customerName ? ` · ${order.customerName}` : ""}
                  </p>
                </div>
                <p className="font-sans text-base font-medium text-ink">
                  {rupees(order.totalCents)}
                </p>
              </div>

              <ul className="mb-3 space-y-1 font-sans text-sm text-ink">
                {items.map((item) => (
                  <li key={item.id}>
                    <span className="text-slate">{item.quantity}×</span> {item.nameSnapshot}
                    {item.variantNameSnapshot && (
                      <span className="text-slate"> ({item.variantNameSnapshot})</span>
                    )}
                    {item.addons.length > 0 && (
                      <span className="text-slate">
                        {" "}
                        + {item.addons.map((a) => a.nameSnapshot).join(", ")}
                      </span>
                    )}
                    {item.notes && (
                      <span className="block pl-6 text-xs italic text-warn">“{item.notes}”</span>
                    )}
                  </li>
                ))}
              </ul>

              {(order.discountCents > 0 || order.taxCents > 0) && (
                <p className="mb-3 font-sans text-xs text-slate">
                  Subtotal {rupees(order.subtotalCents)}
                  {order.discountCents > 0 &&
                    ` · Discount −${rupees(order.discountCents)}${
                      order.couponCode ? ` (${order.couponCode})` : ""
                    }`}
                  {order.taxCents > 0 && ` · Tax ${rupees(order.taxCents)}`}
                </p>
              )}

              {options.length > 0 ? (
                <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                  {options.map((status) => (
                    <button
                      key={status}
                      onClick={() => changeStatus(order.id, status)}
                      disabled={busyId === order.id}
                      className={`rounded-md border px-2.5 py-1 font-sans text-xs disabled:opacity-50 ${
                        status === "CANCELLED" || status === "REFUNDED"
                          ? "border-line text-danger hover:bg-danger/5"
                          : "border-line text-ink hover:bg-paper"
                      }`}
                    >
                      Mark {status.toLowerCase()}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="border-t border-line pt-3 font-sans text-xs text-slate-light">
                  {order.status === "CANCELLED" || order.status === "REFUNDED"
                    ? "This order is closed."
                    : "No further action available for your role."}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
