"use client";

import { useState, useEffect, useCallback, useRef } from "react";

interface RequestRow {
  id: string;
  type: "CALL_STAFF" | "REQUEST_BILL" | "WATER" | "ASSISTANCE";
  status: "PENDING" | "ACKNOWLEDGED" | "RESOLVED";
  note: string | null;
  tableName: string;
  createdAt: string | Date;
}

const TYPE_LABEL: Record<RequestRow["type"], string> = {
  CALL_STAFF: "Call staff",
  REQUEST_BILL: "Bill requested",
  WATER: "Water",
  ASSISTANCE: "Assistance",
};

function timeAgo(value: string | Date): string {
  const mins = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

/**
 * Open guest requests, kept live by the same SSE stream as the orders board.
 * The stream is a change signal only; every event triggers a refetch.
 */
export function StaffRequestsPanel({ initialRequests }: { initialRequests: RequestRow[] }) {
  const [requests, setRequests] = useState<RequestRow[]>(initialRequests);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/staff-requests", { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      setRequests(body.data.requests);
    } catch {
      /* next event or reconnect retries */
    }
  }, []);

  useEffect(() => {
    const source = new EventSource("/api/orders/stream");
    const schedule = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(refresh, 150);
    };
    source.addEventListener("staff_request.created", schedule);
    source.addEventListener("staff_request.updated", schedule);
    // Catch up on anything missed while disconnected.
    source.addEventListener("ready", schedule);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      source.close();
    };
  }, [refresh]);

  async function setStatus(id: string, status: "ACKNOWLEDGED" | "RESOLVED") {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/staff-requests/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error?.message ?? "Couldn't update that request");
        return;
      }
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-label="Guest requests" className="mb-6">
      <h2 className="mb-2 font-display text-xl text-ink">Guest requests</h2>
      {error && (
        <p role="alert" className="mb-2 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {requests.length === 0 ? (
        <p className="rounded-lg border border-line bg-white p-4 font-sans text-sm text-slate">
          No open requests.
        </p>
      ) : (
        <ul className="space-y-2">
          {requests.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-white px-4 py-3"
            >
              <div className="font-sans text-sm">
                <span className="font-medium text-ink">{r.tableName}</span>
                <span className="ml-2 text-slate">{TYPE_LABEL[r.type]}</span>
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                    r.status === "PENDING"
                      ? "bg-amber-100 text-amber-900"
                      : "bg-accent-dim text-accent-deep"
                  }`}
                >
                  {r.status === "PENDING" ? "New" : "Acknowledged"}
                </span>
                <span className="ml-2 text-xs text-slate-light">{timeAgo(r.createdAt)}</span>
                {r.note && <p className="text-xs italic text-warn">“{r.note}”</p>}
              </div>
              <div className="flex gap-2">
                {r.status === "PENDING" && (
                  <button
                    onClick={() => setStatus(r.id, "ACKNOWLEDGED")}
                    disabled={busyId === r.id}
                    className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper disabled:opacity-50"
                  >
                    Acknowledge
                  </button>
                )}
                <button
                  onClick={() => setStatus(r.id, "RESOLVED")}
                  disabled={busyId === r.id}
                  className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper disabled:opacity-50"
                >
                  Resolve
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
