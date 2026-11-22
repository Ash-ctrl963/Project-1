"use client";

import { useState, useEffect } from "react";

interface Row {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  orderCount: number;
  totalSpentCents: number;
  avgOrderCents: number;
  lastOrderAt: string | null;
  isRepeat: boolean;
}

interface Detail {
  customer: Row;
  orders: { id: string; orderNumber: string; status: string; totalCents: number; placedAt: string }[];
}

const rupees = (c: number) => `₹${(c / 100).toFixed(2)}`;
const when = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");

export function CustomersTable({ initial }: { initial: Row[] }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"recent" | "spend" | "orders">("recent");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(async () => {
      const qs = new URLSearchParams({ sort });
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/customers?${qs}`, { cache: "no-store" });
      if (res.ok) setRows((await res.json()).data.customers);
    }, 250);
    return () => clearTimeout(t);
  }, [search, sort]);

  async function open(id: string) {
    setError(null);
    const res = await fetch(`/api/customers/${id}`, { cache: "no-store" });
    if (!res.ok) return setError("Couldn't load that customer");
    setDetail((await res.json()).data);
  }

  return (
    <div className="font-sans">
      <div className="mb-4 flex flex-wrap gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or phone"
          aria-label="Search customers"
          className="rounded-md border border-line px-3 py-2 text-sm"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          aria-label="Sort customers"
          className="rounded-md border border-line px-3 py-2 text-sm"
        >
          <option value="recent">Most recent</option>
          <option value="spend">Highest spend</option>
          <option value="orders">Most orders</option>
        </select>
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-line bg-white p-6 text-sm text-slate">
          No customers yet. They appear when a guest enters a phone number at checkout.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-slate">
              <tr>
                <th className="px-4 py-2">Customer</th>
                <th className="px-4 py-2">Orders</th>
                <th className="px-4 py-2">Spent</th>
                <th className="px-4 py-2">Avg order</th>
                <th className="px-4 py-2">Last order</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => open(r.id)}
                  className="cursor-pointer border-b border-line last:border-0 hover:bg-paper"
                >
                  <td className="px-4 py-2">
                    <span className="text-ink">{r.name ?? "Guest"}</span>
                    <span className="block text-xs text-slate">{r.phone}</span>
                    {r.isRepeat && (
                      <span className="rounded-full bg-accent-dim px-2 py-0.5 text-xs text-accent-deep">
                        Repeat
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">{r.orderCount}</td>
                  <td className="px-4 py-2">{rupees(r.totalSpentCents)}</td>
                  <td className="px-4 py-2">{rupees(r.avgOrderCents)}</td>
                  <td className="px-4 py-2 text-xs text-slate">{when(r.lastOrderAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detail && (
        <div
          className="fixed inset-0 flex items-center justify-center bg-ink/40 p-6"
          onClick={() => setDetail(null)}
        >
          <div
            className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-lg bg-white p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-xl text-ink">{detail.customer.name ?? "Guest"}</h2>
            <p className="mb-3 text-sm text-slate">
              {detail.customer.phone}
              {detail.customer.email ? ` · ${detail.customer.email}` : ""}
            </p>
            <p className="mb-3 text-sm text-ink">
              {detail.customer.orderCount} orders · {rupees(detail.customer.totalSpentCents)} spent
            </p>
            <ul className="mb-4 space-y-1 text-sm">
              {detail.orders.map((o) => (
                <li key={o.id} className="flex justify-between">
                  <span>
                    #{o.orderNumber} <span className="text-xs text-slate">{o.status}</span>
                  </span>
                  <span>
                    {rupees(o.totalCents)}
                    <span className="ml-2 text-xs text-slate-light">
                      {new Date(o.placedAt).toLocaleDateString()}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <button onClick={() => setDetail(null)} className="text-sm text-slate underline">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
