"use client";

import { useState } from "react";
import type { Role } from "@/db/schema";

interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discountType: "PERCENT" | "FIXED";
  discountValue: number;
  maxDiscountCents: number | null;
  minOrderAmountCents: number | null;
  scope: "RESTAURANT" | "BRANCH" | "CATEGORY" | "ITEM";
  scopeId: string | null;
  usageLimit: number | null;
  // Two shapes arrive here: real Date objects when this list is passed down
  // from the server component, and ISO strings when a coupon comes back
  // from a JSON fetch after a create/update. Neither is rendered today, so
  // the union is honest about both rather than forcing a cast.
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  isActive: boolean;
}

interface Branch {
  id: string;
  name: string;
}

interface Category {
  id: string;
  name: string;
}

interface MenuItem {
  id: string;
  name: string;
}

function rupees(cents: number): string {
  return `₹${(cents / 100).toFixed(2)}`;
}

function toCents(rupeeInput: string): number | undefined {
  const n = Number(rupeeInput);
  if (Number.isNaN(n) || rupeeInput.trim() === "") return undefined;
  return Math.round(n * 100);
}

function describeDiscount(coupon: Coupon): string {
  if (coupon.discountType === "PERCENT") {
    const pct = (coupon.discountValue / 100).toFixed(2).replace(/\.00$/, "");
    const cap = coupon.maxDiscountCents ? ` (up to ${rupees(coupon.maxDiscountCents)})` : "";
    return `${pct}% off${cap}`;
  }
  return `${rupees(coupon.discountValue)} off`;
}

function describeScope(coupon: Coupon, branches: Branch[], categories: Category[], items: MenuItem[]): string {
  if (coupon.scope === "RESTAURANT") return "Whole order";
  if (coupon.scope === "BRANCH") {
    return `Branch: ${branches.find((b) => b.id === coupon.scopeId)?.name ?? "unknown"}`;
  }
  if (coupon.scope === "CATEGORY") {
    return `Category: ${categories.find((c) => c.id === coupon.scopeId)?.name ?? "unknown"}`;
  }
  return `Item: ${items.find((i) => i.id === coupon.scopeId)?.name ?? "unknown"}`;
}

async function parseJson(res: Response) {
  return res.json().catch(() => ({}));
}

export function CouponsManager({
  initialCoupons,
  branches,
  categories,
  items,
  role,
}: {
  initialCoupons: Coupon[];
  branches: Branch[];
  categories: Category[];
  items: MenuItem[];
  role: Role;
}) {
  const [coupons, setCoupons] = useState<Coupon[]>(initialCoupons);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canManage = role === "RESTAURANT_OWNER" || role === "MANAGER";

  const [form, setForm] = useState({
    code: "",
    description: "",
    discountType: "PERCENT" as "PERCENT" | "FIXED",
    discountValue: "", // percent as e.g. "10", fixed as rupees e.g. "50"
    maxDiscountRupees: "",
    minOrderRupees: "",
    scope: "RESTAURANT" as Coupon["scope"],
    scopeId: "",
    usageLimit: "",
  });

  function resetForm() {
    setForm({
      code: "",
      description: "",
      discountType: "PERCENT",
      discountValue: "",
      maxDiscountRupees: "",
      minOrderRupees: "",
      scope: "RESTAURANT",
      scopeId: "",
      usageLimit: "",
    });
  }

  async function createCoupon() {
    setError(null);
    if (!form.code.trim() || !form.discountValue.trim()) {
      setError("Code and discount value are required");
      return;
    }
    const discountValue =
      form.discountType === "PERCENT"
        ? Math.round(Number(form.discountValue) * 100) // rupees->basis points: 10% -> 1000bp
        : toCents(form.discountValue);
    if (discountValue === undefined || Number.isNaN(discountValue)) {
      setError("Enter a valid discount value");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: form.code,
          description: form.description || undefined,
          discountType: form.discountType,
          discountValue,
          maxDiscountCents: toCents(form.maxDiscountRupees),
          minOrderAmountCents: toCents(form.minOrderRupees),
          scope: form.scope,
          scopeId: form.scope === "RESTAURANT" ? undefined : form.scopeId || undefined,
          usageLimit: form.usageLimit ? Number(form.usageLimit) : undefined,
        }),
      });
      const body = await parseJson(res);
      if (!res.ok) {
        setError(body?.error?.message ?? "Could not create coupon");
        return;
      }
      setCoupons((prev) => [...prev, body.data.coupon]);
      resetForm();
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleActive(coupon: Coupon) {
    setError(null);
    const res = await fetch(`/api/coupons/${coupon.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !coupon.isActive }),
    });
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not update coupon");
      return;
    }
    setCoupons((prev) => prev.map((c) => (c.id === coupon.id ? body.data.coupon : c)));
  }

  async function deleteCoupon(coupon: Coupon) {
    setError(null);
    if (!confirm(`Delete coupon ${coupon.code}? This can't be undone.`)) return;
    const res = await fetch(`/api/coupons/${coupon.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await parseJson(res);
      setError(body?.error?.message ?? "Could not delete coupon");
      return;
    }
    setCoupons((prev) => prev.filter((c) => c.id !== coupon.id));
  }

  return (
    <div className="space-y-8 font-sans">
      {error && (
        <p className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-paper text-xs uppercase tracking-wide text-slate-light">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Discount</th>
              <th className="px-4 py-3">Scope</th>
              <th className="px-4 py-3">Min. order</th>
              <th className="px-4 py-3">Status</th>
              {canManage && <th className="px-4 py-3" />}
            </tr>
          </thead>
          <tbody>
            {coupons.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-slate-light">
                  No coupons yet.
                </td>
              </tr>
            )}
            {coupons.map((coupon) => (
              <tr key={coupon.id} className="border-t border-line">
                <td className="px-4 py-3 font-medium text-ink">{coupon.code}</td>
                <td className="px-4 py-3 text-slate">{describeDiscount(coupon)}</td>
                <td className="px-4 py-3 text-slate">
                  {describeScope(coupon, branches, categories, items)}
                </td>
                <td className="px-4 py-3 text-slate">
                  {coupon.minOrderAmountCents ? rupees(coupon.minOrderAmountCents) : "—"}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${
                      coupon.isActive ? "bg-accent-dim text-accent-deep" : "bg-paper text-slate-light"
                    }`}
                  >
                    {coupon.isActive ? "Active" : "Disabled"}
                  </span>
                </td>
                {canManage && (
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => toggleActive(coupon)}
                      className="mr-3 text-xs text-slate hover:text-ink"
                    >
                      {coupon.isActive ? "Disable" : "Enable"}
                    </button>
                    <button
                      onClick={() => deleteCoupon(coupon)}
                      className="text-xs text-danger hover:underline"
                    >
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage && (
        <div className="rounded-lg border border-line p-5">
          <h2 className="mb-4 font-display text-lg text-ink">New coupon</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <input
              placeholder="CODE"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              className="rounded-md border border-line px-3 py-2 text-sm"
            />
            <select
              value={form.discountType}
              onChange={(e) =>
                setForm({ ...form, discountType: e.target.value as "PERCENT" | "FIXED" })
              }
              className="rounded-md border border-line px-3 py-2 text-sm"
            >
              <option value="PERCENT">Percent off</option>
              <option value="FIXED">Fixed amount off</option>
            </select>
            <input
              placeholder={form.discountType === "PERCENT" ? "e.g. 10 (for 10%)" : "Amount (₹)"}
              value={form.discountValue}
              onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
              className="rounded-md border border-line px-3 py-2 text-sm"
            />
            <select
              value={form.scope}
              onChange={(e) =>
                setForm({ ...form, scope: e.target.value as Coupon["scope"], scopeId: "" })
              }
              className="rounded-md border border-line px-3 py-2 text-sm"
            >
              <option value="RESTAURANT">Whole order</option>
              <option value="BRANCH">One branch</option>
              <option value="CATEGORY">One category</option>
              <option value="ITEM">One item</option>
            </select>
            {form.scope !== "RESTAURANT" && (
              <select
                value={form.scopeId}
                onChange={(e) => setForm({ ...form, scopeId: e.target.value })}
                className="rounded-md border border-line px-3 py-2 text-sm"
              >
                <option value="">Choose...</option>
                {(form.scope === "BRANCH" ? branches : form.scope === "CATEGORY" ? categories : items).map(
                  (option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  )
                )}
              </select>
            )}
            {form.discountType === "PERCENT" && (
              <input
                placeholder="Max discount (₹, optional)"
                value={form.maxDiscountRupees}
                onChange={(e) => setForm({ ...form, maxDiscountRupees: e.target.value })}
                className="rounded-md border border-line px-3 py-2 text-sm"
              />
            )}
            <input
              placeholder="Min. order (₹, optional)"
              value={form.minOrderRupees}
              onChange={(e) => setForm({ ...form, minOrderRupees: e.target.value })}
              className="rounded-md border border-line px-3 py-2 text-sm"
            />
            <input
              placeholder="Usage limit (optional)"
              value={form.usageLimit}
              onChange={(e) => setForm({ ...form, usageLimit: e.target.value })}
              className="rounded-md border border-line px-3 py-2 text-sm"
            />
            <input
              placeholder="Description (optional)"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="col-span-2 rounded-md border border-line px-3 py-2 text-sm md:col-span-3"
            />
          </div>
          <p className="mt-3 text-xs text-slate-light">
            Usage limit is recorded but not yet enforced -- redemption tracking arrives with
            orders in Phase 5.
          </p>
          <button
            onClick={createCoupon}
            disabled={submitting}
            className="mt-4 rounded-md bg-accent px-4 py-2 text-sm text-white disabled:opacity-50"
          >
            {submitting ? "Creating..." : "Create coupon"}
          </button>
        </div>
      )}
    </div>
  );
}
