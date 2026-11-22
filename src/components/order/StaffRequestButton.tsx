"use client";

import { useState } from "react";

type Source =
  | { kind: "table"; slug: string; tableToken: string }
  | { kind: "tracking"; trackingToken: string };

const OPTIONS = [
  { type: "CALL_STAFF", label: "Call staff" },
  { type: "WATER", label: "Water" },
  { type: "REQUEST_BILL", label: "Request bill" },
] as const;

/**
 * Lets a guest ping the floor without placing an order. Works from the menu
 * page (identified by table token) or from the order tracking page
 * (identified by tracking token); the server resolves either to a table.
 */
export function StaffRequestButton({ source }: { source: Source }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(type: string, label: string) {
    setBusy(type);
    setError(null);
    try {
      const url =
        source.kind === "table"
          ? `/api/order/${source.slug}/staff-requests`
          : `/api/order/track/${source.trackingToken}/staff-requests`;
      const body =
        source.kind === "table" ? { tableToken: source.tableToken, type } : { type };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error?.message ?? "Couldn't send that. Please try again.");
        return;
      }
      setSent(label);
      setOpen(false);
    } catch {
      setError("Could not reach the server -- check your connection");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed bottom-4 right-4 z-30 font-sans">
      {sent && !open && (
        <p
          role="status"
          className="mb-2 rounded-md bg-white px-3 py-2 text-xs text-accent-deep shadow border border-line"
        >
          {sent} — we&rsquo;re on our way.
        </p>
      )}
      {open && (
        <div className="mb-2 w-44 rounded-lg border border-line bg-white p-2 shadow">
          {OPTIONS.map((o) => (
            <button
              key={o.type}
              onClick={() => send(o.type, o.label)}
              disabled={busy !== null}
              className="block w-full rounded-md px-3 py-2 text-left text-sm text-ink hover:bg-paper disabled:opacity-50"
            >
              {busy === o.type ? "Sending…" : o.label}
            </button>
          ))}
          {error && (
            <p role="alert" className="px-3 pt-1 text-xs text-danger">
              {error}
            </p>
          )}
        </div>
      )}
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="rounded-full border border-line bg-white px-4 py-2 text-sm text-ink shadow hover:border-accent"
      >
        Need help?
      </button>
    </div>
  );
}
