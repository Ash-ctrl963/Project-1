"use client";

import { useState } from "react";
import type { AnalyticsReport } from "@/lib/analytics/service";

type Report = Omit<AnalyticsReport, "range"> & { range: { preset: string } };

const PRESETS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last7", label: "Last 7 days" },
  { id: "last30", label: "Last 30 days" },
  { id: "custom", label: "Custom" },
] as const;

const rupees = (c: number) => `₹${(c / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full rounded bg-line" aria-hidden="true">
      <div className="h-2 rounded bg-accent" style={{ width: `${value > 0 ? pct : 0}%` }} />
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-white p-4">
      <h2 className="mb-3 font-display text-lg text-ink">{title}</h2>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="text-sm text-slate-light">No data for this period.</p>;
}

export function AnalyticsDashboard({ initial }: { initial: Report }) {
  const [report, setReport] = useState<Report>(initial);
  const [preset, setPreset] = useState<string>("last7");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(nextPreset: string, f = from, t = to) {
    setPreset(nextPreset);
    if (nextPreset === "custom" && (!f || !t)) return; // wait for both dates
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ preset: nextPreset });
      if (nextPreset === "custom") {
        qs.set("from", f);
        qs.set("to", t);
      }
      const res = await fetch(`/api/analytics?${qs}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return setError(body?.error?.message ?? "Couldn't load the report");
      setReport(body.data.report);
    } finally {
      setLoading(false);
    }
  }

  const s = report.summary;
  const maxDaily = Math.max(0, ...report.daily.map((d) => d.revenueCents));
  const maxHour = Math.max(0, ...report.peakHours.map((h) => h.orderCount));
  const maxCat = Math.max(0, ...report.categoryRevenue.map((c) => c.revenueCents));
  const c = report.customers;

  return (
    <div className="font-sans">
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => load(p.id)}
            aria-pressed={preset === p.id}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              preset === p.id ? "border-accent bg-accent-dim text-accent-deep" : "border-line text-ink"
            }`}
          >
            {p.label}
          </button>
        ))}
        {preset === "custom" && (
          <>
            <input
              type="date"
              value={from}
              aria-label="From date"
              onChange={(e) => {
                setFrom(e.target.value);
                void load("custom", e.target.value, to);
              }}
              className="rounded-md border border-line px-2 py-1.5 text-sm"
            />
            <input
              type="date"
              value={to}
              aria-label="To date"
              onChange={(e) => {
                setTo(e.target.value);
                void load("custom", from, e.target.value);
              }}
              className="rounded-md border border-line px-2 py-1.5 text-sm"
            />
          </>
        )}
        {loading && <span className="text-xs text-slate">Loading…</span>}
      </div>
      {error && <p role="alert" className="mb-4 text-sm text-danger">{error}</p>}

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Revenue", rupees(s.revenueCents)],
          ["Orders", String(s.orderCount)],
          ["Avg order value", rupees(s.avgOrderValueCents)],
          [
            "Repeat customers",
            c.repeatRate === null ? "—" : `${Math.round(c.repeatRate * 100)}%`,
          ],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line bg-white p-4">
            <p className="text-xs text-slate">{label}</p>
            <p className="font-display text-2xl text-ink">{value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Revenue by day">
          {s.orderCount === 0 ? <Empty /> : (
            <ul className="space-y-2 text-sm">
              {report.daily.map((d) => (
                <li key={d.date}>
                  <div className="flex justify-between">
                    <span className="text-slate">{d.date}</span>
                    <span>{rupees(d.revenueCents)} · {d.orderCount} orders</span>
                  </div>
                  <Bar value={d.revenueCents} max={maxDaily} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Peak hours">
          {s.orderCount === 0 ? <Empty /> : (
            <ul className="space-y-1 text-xs">
              {report.peakHours
                .filter((h) => h.orderCount > 0)
                .map((h) => (
                  <li key={h.hour} className="flex items-center gap-2">
                    <span className="w-12 text-slate">{String(h.hour).padStart(2, "0")}:00</span>
                    <div className="flex-1"><Bar value={h.orderCount} max={maxHour} /></div>
                    <span className="w-8 text-right">{h.orderCount}</span>
                  </li>
                ))}
            </ul>
          )}
        </Card>

        <Card title="Top items">
          {report.topItems.length === 0 ? <Empty /> : (
            <ol className="space-y-1 text-sm">
              {report.topItems.map((i) => (
                <li key={i.menuItemId} className="flex justify-between">
                  <span>{i.name}</span>
                  <span className="text-slate">{i.quantity} sold · {rupees(i.revenueCents)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Slowest items (current menu)">
          {report.worstItems.length === 0 ? <Empty /> : (
            <ol className="space-y-1 text-sm">
              {report.worstItems.map((i) => (
                <li key={i.menuItemId} className="flex justify-between">
                  <span>{i.name}</span>
                  <span className="text-slate">{i.quantity} sold</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Revenue by category">
          {report.categoryRevenue.length === 0 ? <Empty /> : (
            <ul className="space-y-2 text-sm">
              {report.categoryRevenue.map((cat) => (
                <li key={cat.category}>
                  <div className="flex justify-between">
                    <span>{cat.category}</span>
                    <span className="text-slate">{rupees(cat.revenueCents)}</span>
                  </div>
                  <Bar value={cat.revenueCents} max={maxCat} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Coupon usage">
          {report.coupons.length === 0 ? <Empty /> : (
            <ul className="space-y-1 text-sm">
              {report.coupons.map((cp) => (
                <li key={cp.code} className="flex justify-between">
                  <span>{cp.code}</span>
                  <span className="text-slate">
                    {cp.uses} uses · −{rupees(cp.discountCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Table performance">
          {report.tables.length === 0 ? <Empty /> : (
            <ul className="space-y-1 text-sm">
              {report.tables.map((t) => (
                <li key={t.tableId} className="flex justify-between">
                  <span>{t.name}</span>
                  <span className="text-slate">{t.orderCount} orders · {rupees(t.revenueCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Customers">
          <p className="text-sm text-ink">
            {c.uniqueCustomers} identified · {c.repeatCustomers} repeat
          </p>
          <p className="text-xs text-slate">
            {c.anonymousOrders} orders had no phone number, so aren&rsquo;t counted in the repeat
            rate.
          </p>
        </Card>
      </div>
    </div>
  );
}
