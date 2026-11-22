"use client";

import type { Insights } from "@/lib/ai/insights";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const rupees = (c: number) => `₹${(c / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

function Card({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="rounded-lg border border-line bg-white p-4">
      <h2 className="font-display text-lg text-ink">{title}</h2>
      {note && <p className="mb-2 text-xs text-slate-light">{note}</p>}
      <div className={note ? "" : "mt-2"}>{children}</div>
    </section>
  );
}

const Muted = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-slate-light">{children}</p>
);

export function InsightsView({ data, timezone }: { data: Insights; timezone: string }) {
  const { forecast, anomalies, menu, customers, inventory } = data;

  return (
    <div className="grid gap-4 font-sans md:grid-cols-2">
      <div className="md:col-span-2">
        <Card
          title="Things to review"
          note="Unusual patterns found in your data. These are prompts for a human look, not conclusions - each can have an ordinary explanation."
        >
          {anomalies.anomalies.length === 0 ? (
            <Muted>Nothing unusual stood out in the checks run: {anomalies.checked.join("; ").toLowerCase()}.</Muted>
          ) : (
            <ul className="space-y-3">
              {anomalies.anomalies.map((a) => (
                <li key={a.id} className="rounded-md border border-line p-3 text-sm">
                  <p className="font-medium text-ink">
                    {a.title}
                    <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-normal text-amber-900">
                      Needs review
                    </span>
                  </p>
                  <p className="text-slate">{a.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Next 7 days" note={forecast.daily.status === "ok" ? `Estimate: ${forecast.daily.method}` : undefined}>
        {forecast.daily.status !== "ok" ? (
          <Muted>{forecast.daily.reason}</Muted>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {forecast.daily.points.map((p) => (
                <tr key={p.date} className="border-b border-line last:border-0">
                  <td className="py-1 text-slate">{DAYS[p.weekday]} {p.date.slice(5)}</td>
                  <td className="py-1">{rupees(p.expectedRevenueCents)}</td>
                  <td className="py-1 text-xs text-slate-light">
                    {rupees(p.lowRevenueCents)}–{rupees(p.highRevenueCents)}
                  </td>
                  <td className="py-1 text-xs text-slate-light">~{p.expectedOrders} orders</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-xs text-slate-light">{forecast.disclaimer}</p>
      </Card>

      <Card title="Typical busy hours" note={`By weekday, ${timezone} time`}>
        {forecast.hourly.status !== "ok" ? (
          <Muted>{forecast.hourly.reason}</Muted>
        ) : (
          <ul className="space-y-1 text-sm">
            {forecast.hourly.points.map((p) => (
              <li key={p.weekday} className="flex justify-between">
                <span className="text-slate">{DAYS[p.weekday]}</span>
                <span>{p.peakHours.map((h) => `${hourLabel(h.hour)} (~${h.expectedOrders})`).join(", ") || "—"}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Expected item demand" note="Units over the next 7 days, from the last 28 days of sales">
        {forecast.itemDemand.status !== "ok" ? (
          <Muted>{forecast.itemDemand.reason}</Muted>
        ) : (
          <ul className="space-y-1 text-sm">
            {forecast.itemDemand.items.map((i) => (
              <li key={i.menuItemId} className="flex justify-between">
                <span>{i.name}</span>
                <span className="text-slate">~{i.expectedUnitsNext7Days}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Items selling less" note="Down 30%+ versus the previous 28 days">
        {menu.declining.length === 0 ? (
          <Muted>No item has dropped sharply.</Muted>
        ) : (
          <ul className="space-y-1 text-sm">
            {menu.declining.map((d) => (
              <li key={d.menuItemId} className="flex justify-between">
                <span>{d.name}</span>
                <span className="text-slate">{d.previousQty} → {d.currentQty} ({d.changePct}%)</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Worth promoting" note="Low sellers on your available menu (sales volume only)">
        {menu.promotionCandidates.length === 0 ? (
          <Muted>Not enough menu history to suggest anything yet.</Muted>
        ) : (
          <ul className="space-y-1 text-sm">
            {menu.promotionCandidates.slice(0, 6).map((p) => (
              <li key={p.menuItemId} className="flex justify-between">
                <span>{p.name}</span>
                <span className="text-slate">{p.soldLast28Days} sold</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-light">{menu.margin.reason}</p>
      </Card>

      <Card title="Often bought together" note="Last 28 days, pairs in 3+ orders">
        {menu.combos.length === 0 ? (
          <Muted>No pair has been ordered together often enough yet.</Muted>
        ) : (
          <ul className="space-y-1 text-sm">
            {menu.combos.map((c) => (
              <li key={c.itemA.menuItemId + c.itemB.menuItemId} className="flex justify-between">
                <span>{c.itemA.name} + {c.itemB.name}</span>
                <span className="text-slate">{c.orders} orders</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Customers" note="Guests who gave a phone number">
        {customers.totalCustomers === 0 ? (
          <Muted>No identified customers yet.</Muted>
        ) : (
          <>
            <ul className="mb-3 grid grid-cols-3 gap-2 text-center text-xs">
              {Object.entries(customers.segments).map(([k, v]) => (
                <li key={k} className="rounded-md border border-line py-2">
                  <p className="font-display text-lg text-ink">{v}</p>
                  <p className="text-slate">{k.replace("_", " ").toLowerCase()}</p>
                </li>
              ))}
            </ul>
            <p className="text-sm text-ink">
              Average lifetime value {rupees(customers.avgLifetimeValueCents)}
            </p>
            {customers.atRisk.length > 0 && (
              <>
                <p className="mt-3 text-xs font-medium text-slate">At risk (highest spend first)</p>
                <ul className="space-y-1 text-sm">
                  {customers.atRisk.slice(0, 5).map((c) => (
                    <li key={c.customerId} className="flex justify-between">
                      <span>{c.name ?? "Guest"}</span>
                      <span className="text-slate">
                        {c.daysSinceLastOrder.toFixed(0)}d since last visit (usually every {c.typicalGapDays}d)
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-xs text-slate-light">{customers.disclaimer}</p>
          </>
        )}
      </Card>

      <Card title="Inventory">
        <p className="text-sm text-slate">{inventory.message}</p>
      </Card>
    </div>
  );
}
