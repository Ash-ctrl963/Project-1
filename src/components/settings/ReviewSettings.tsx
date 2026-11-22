"use client";

import { useState } from "react";

export function ReviewSettings({
  initialUrl,
  initialRedirect,
  signed,
}: {
  initialUrl: string | null;
  initialRedirect: boolean;
  signed: boolean;
}) {
  const [saved, setSaved] = useState<string | null>(initialUrl);
  const [value, setValue] = useState(initialUrl ?? "");
  const [redirect, setRedirect] = useState(initialRedirect);
  const [initialRedirectSaved, setInitialRedirectSaved] = useState(initialRedirect);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(next: string | null, redirectNext: boolean = redirect) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/review", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewUrl: next, redirectOnOrder: redirectNext }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ ok: false, text: body?.error?.message ?? "Couldn't save that" });
        return;
      }
      setSaved(body.data.reviewUrl);
      setRedirect(body.data.redirectOnOrder);
      setInitialRedirectSaved(body.data.redirectOnOrder);
      setValue(body.data.reviewUrl ?? "");
      setMessage({
        ok: true,
        text: body.data.reviewUrl
          ? body.data.redirectOnOrder
            ? "Saved. Guests are sent here right after they order."
            : "Saved. Guests get a Leave a review button once their order is paid or served."
          : "Cleared. Guests will see the built-in thank-you page.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-xl rounded-lg border border-line bg-white p-5 font-sans">
      <h2 className="mb-1 font-display text-xl text-ink">Review page</h2>
      <p className="mb-4 text-sm text-slate">
        After a guest&rsquo;s order is paid or served, the thank-you page offers a &ldquo;Leave a
        review&rdquo; button. Set the address of your review app here. Leave it empty to show a
        simple placeholder instead.
      </p>
      <label htmlFor="review-url" className="mb-1 block text-sm text-ink">
        Review page URL
      </label>
      <input
        id="review-url"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="https://reviews.example.com/my-cafe"
        inputMode="url"
        className="mb-3 w-full rounded-md border border-line px-3 py-2 text-sm"
      />
      <label className="mb-4 flex items-start gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={redirect}
          onChange={(e) => setRedirect(e.target.checked)}
          className="mt-1"
        />
        <span>
          Send guests to the review page right after they place their order
          <span className="block text-xs text-slate">
            With online payment on, this happens as soon as the payment succeeds; with pay-at-table
            it happens straight after ordering, so the guest leaves their order-tracking page.
          </span>
        </span>
      </label>
      <div className="flex gap-2">
        <button
          onClick={() => save(value.trim() || null)}
          disabled={busy || (value.trim() === (saved ?? "") && redirect === initialRedirectSaved)}
          className="rounded-md bg-ink px-4 py-2 text-sm text-paper disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        {saved && (
          <button
            onClick={() => save(null)}
            disabled={busy}
            className="rounded-md border border-line px-4 py-2 text-sm text-ink disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mt-3 text-sm ${message.ok ? "text-accent-deep" : "text-danger"}`}>
          {message.text}
        </p>
      )}
      <p className="mt-4 text-xs text-slate-light">
        Your review app receives <code>restaurant</code>, <code>order</code> and <code>placed</code>
        {signed ? " and a verifiable signature (sig)" : ""} as query parameters. It never receives
        the guest&rsquo;s name, phone, email or order link.
        {signed ? "" : " Set REVIEW_LINK_SIGNING_SECRET on the server to also include a signature."}
      </p>
    </section>
  );
}
