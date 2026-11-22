"use client";

import { useState } from "react";
import type { Role } from "@/db/schema";

interface Category {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
}

interface Variant {
  id: string;
  menuItemId: string;
  name: string;
  priceCents: number;
  isDefault: boolean;
  isActive: boolean;
}

interface Addon {
  id: string;
  menuItemId: string;
  name: string;
  priceCents: number;
  isActive: boolean;
}

interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  isVegetarian: boolean;
  dietaryTags: string[];
  isAvailable: boolean;
  isPopular: boolean;
  prepTimeMinutes: number | null;
  isActive: boolean;
}

interface ItemEntry {
  item: MenuItem;
  variants: Variant[];
  addons: Addon[];
}

function rupees(cents: number): string {
  return `₹${(cents / 100).toFixed(2)}`;
}

function toCents(rupeeInput: string): number | undefined {
  const n = Number(rupeeInput);
  if (Number.isNaN(n) || rupeeInput.trim() === "") return undefined;
  return Math.round(n * 100);
}

async function parseJson(res: Response) {
  return res.json().catch(() => ({}));
}

export function MenuManager({
  initialCategories,
  initialItems,
  role,
}: {
  initialCategories: Category[];
  initialItems: ItemEntry[];
  role: Role;
}) {
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [items, setItems] = useState<ItemEntry[]>(initialItems);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    initialCategories[0]?.id ?? ""
  );
  const [error, setError] = useState<string | null>(null);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newItem, setNewItem] = useState({ name: "", price: "" });
  const [newVariant, setNewVariant] = useState({ name: "", price: "" });
  const [newAddon, setNewAddon] = useState({ name: "", price: "" });
  const [submitting, setSubmitting] = useState(false);

  const canManage = role === "RESTAURANT_OWNER" || role === "MANAGER";
  const visibleItems = items.filter((e) => e.item.categoryId === selectedCategoryId);

  function updateItemEntry(itemId: string, entry: ItemEntry) {
    setItems((all) => all.map((e) => (e.item.id === itemId ? entry : e)));
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newCategoryName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/menu/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCategoryName.trim() }),
      });
      const body = await parseJson(res);
      if (!res.ok) return setError(body.error?.message ?? "Couldn't create the category");
      setCategories((c) => [...c, body.data.category]);
      setSelectedCategoryId(body.data.category.id);
      setNewCategoryName("");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const priceCents = toCents(newItem.price);
    if (!newItem.name.trim() || priceCents === undefined || !selectedCategoryId) {
      setError("Item name and a valid price are required");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/menu/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId: selectedCategoryId,
          name: newItem.name.trim(),
          priceCents,
        }),
      });
      const body = await parseJson(res);
      if (!res.ok) return setError(body.error?.message ?? "Couldn't create the item");
      setItems((all) => [...all, body.data.item]);
      setNewItem({ name: "", price: "" });
    } finally {
      setSubmitting(false);
    }
  }

  async function patchItem(itemId: string, patch: Record<string, unknown>) {
    const res = await fetch(`/api/menu/items/${itemId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const body = await parseJson(res);
    if (!res.ok) {
      setError(body.error?.message ?? "Couldn't update the item");
      return;
    }
    updateItemEntry(itemId, body.data.item);
  }

  async function handleDeleteItem(itemId: string) {
    const res = await fetch(`/api/menu/items/${itemId}`, { method: "DELETE" });
    const body = await parseJson(res);
    if (!res.ok) return setError(body.error?.message ?? "Couldn't delete the item");
    setItems((all) => all.filter((e) => e.item.id !== itemId));
    if (expandedItemId === itemId) setExpandedItemId(null);
  }

  async function handleAddVariant(itemId: string, e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const priceCents = toCents(newVariant.price);
    if (!newVariant.name.trim() || priceCents === undefined) return;
    const res = await fetch(`/api/menu/items/${itemId}/variants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newVariant.name.trim(), priceCents }),
    });
    const body = await parseJson(res);
    if (!res.ok) return setError(body.error?.message ?? "Couldn't add the variant");
    const entry = items.find((e) => e.item.id === itemId);
    if (entry) updateItemEntry(itemId, { ...entry, variants: [...entry.variants, body.data.variant] });
    setNewVariant({ name: "", price: "" });
  }

  async function handleAddAddon(itemId: string, e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const priceCents = toCents(newAddon.price || "0");
    if (!newAddon.name.trim() || priceCents === undefined) return;
    const res = await fetch(`/api/menu/items/${itemId}/addons`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newAddon.name.trim(), priceCents }),
    });
    const body = await parseJson(res);
    if (!res.ok) return setError(body.error?.message ?? "Couldn't add the add-on");
    const entry = items.find((e) => e.item.id === itemId);
    if (entry) updateItemEntry(itemId, { ...entry, addons: [...entry.addons, body.data.addon] });
    setNewAddon({ name: "", price: "" });
  }

  async function handleDeleteVariant(itemId: string, variantId: string) {
    const res = await fetch(`/api/menu/items/${itemId}/variants/${variantId}`, {
      method: "DELETE",
    });
    if (!res.ok) return setError("Couldn't remove the variant");
    const entry = items.find((e) => e.item.id === itemId);
    if (entry)
      updateItemEntry(itemId, { ...entry, variants: entry.variants.filter((v) => v.id !== variantId) });
  }

  async function handleDeleteAddon(itemId: string, addonId: string) {
    const res = await fetch(`/api/menu/items/${itemId}/addons/${addonId}`, { method: "DELETE" });
    if (!res.ok) return setError("Couldn't remove the add-on");
    const entry = items.find((e) => e.item.id === itemId);
    if (entry) updateItemEntry(itemId, { ...entry, addons: entry.addons.filter((a) => a.id !== addonId) });
  }

  return (
    <div>
      {error && (
        <p role="alert" className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_1fr]">
        {/* Categories */}
        <div>
          <p className="mb-2 font-sans text-sm font-medium text-ink">Categories</p>
          <div className="mb-3 space-y-1">
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedCategoryId(c.id)}
                className={`block w-full rounded-md px-3 py-2 text-left font-sans text-sm ${
                  c.id === selectedCategoryId ? "bg-accent-dim text-accent-deep" : "text-slate hover:bg-white"
                }`}
              >
                {c.name}
                {!c.isActive && <span className="ml-1 text-xs text-slate-light">(hidden)</span>}
              </button>
            ))}
            {categories.length === 0 && (
              <p className="font-sans text-sm text-slate">No categories yet.</p>
            )}
          </div>
          {canManage && (
            <form onSubmit={handleCreateCategory} className="flex gap-2">
              <input
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="New category"
                className="w-full rounded-md border border-line bg-white px-2.5 py-1.5 font-sans text-sm"
              />
              <button
                type="submit"
                disabled={submitting}
                className="shrink-0 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm text-ink hover:bg-paper disabled:opacity-50"
              >
                +
              </button>
            </form>
          )}
        </div>

        {/* Items */}
        <div>
          {canManage && selectedCategoryId && (
            <form
              onSubmit={handleCreateItem}
              className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-white p-4"
            >
              <label className="font-sans text-sm text-slate">
                Item name
                <input
                  value={newItem.name}
                  onChange={(e) => setNewItem((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Cappuccino"
                  required
                  className="mt-1 block w-48 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm"
                />
              </label>
              <label className="font-sans text-sm text-slate">
                Price (₹)
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={newItem.price}
                  onChange={(e) => setNewItem((f) => ({ ...f, price: e.target.value }))}
                  placeholder="180.00"
                  required
                  className="mt-1 block w-28 rounded-md border border-line px-2.5 py-1.5 font-sans text-sm"
                />
              </label>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-md bg-ink px-4 py-1.5 font-sans text-sm font-medium text-paper hover:bg-accent-deep disabled:opacity-50"
              >
                Add item
              </button>
            </form>
          )}

          <div className="space-y-3">
            {visibleItems.map(({ item, variants, addons }) => (
              <div key={item.id} className="rounded-lg border border-line bg-white p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-sans text-base font-medium text-ink">
                      {item.name}
                      {item.isPopular && (
                        <span className="ml-2 rounded-full bg-accent-dim px-2 py-0.5 text-xs text-accent-deep">
                          Popular
                        </span>
                      )}
                      {!item.isAvailable && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                          Sold out
                        </span>
                      )}
                      {!item.isActive && (
                        <span className="ml-2 rounded-full bg-line px-2 py-0.5 text-xs text-slate">
                          Hidden
                        </span>
                      )}
                    </p>
                    <p className="font-sans text-sm text-slate">{rupees(item.priceCents)}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setExpandedItemId(expandedItemId === item.id ? null : item.id)}
                      className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                    >
                      {expandedItemId === item.id ? "Close" : "Manage"}
                    </button>
                  </div>
                </div>

                {expandedItemId === item.id && canManage && (
                  <div className="mt-4 space-y-4 border-t border-line pt-4">
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => patchItem(item.id, { isAvailable: !item.isAvailable })}
                        className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                      >
                        {item.isAvailable ? "Mark sold out" : "Mark available"}
                      </button>
                      <button
                        onClick={() => patchItem(item.id, { isPopular: !item.isPopular })}
                        className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                      >
                        {item.isPopular ? "Unmark popular" : "Mark popular"}
                      </button>
                      <button
                        onClick={() => patchItem(item.id, { isActive: !item.isActive })}
                        className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                      >
                        {item.isActive ? "Hide from menu" : "Unhide"}
                      </button>
                      <button
                        onClick={() => handleDeleteItem(item.id)}
                        className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-danger hover:bg-danger/5"
                      >
                        Delete permanently
                      </button>
                    </div>

                    {/* Variants */}
                    <div>
                      <p className="mb-2 font-sans text-sm font-medium text-ink">
                        Variants <span className="font-normal text-slate-light">(pick one, e.g. size)</span>
                      </p>
                      <div className="mb-2 space-y-1">
                        {variants.map((v) => (
                          <div key={v.id} className="flex items-center justify-between font-sans text-sm">
                            <span>
                              {v.name} — {rupees(v.priceCents)}
                              {v.isDefault && <span className="ml-1 text-xs text-slate-light">(default)</span>}
                            </span>
                            <button
                              onClick={() => handleDeleteVariant(item.id, v.id)}
                              className="text-xs text-danger hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        {variants.length === 0 && (
                          <p className="font-sans text-xs text-slate-light">No variants yet.</p>
                        )}
                      </div>
                      <form onSubmit={(e) => handleAddVariant(item.id, e)} className="flex gap-2">
                        <input
                          value={newVariant.name}
                          onChange={(e) => setNewVariant((f) => ({ ...f, name: e.target.value }))}
                          placeholder="Large"
                          className="w-28 rounded-md border border-line px-2 py-1 font-sans text-xs"
                        />
                        <input
                          type="number"
                          step="0.01"
                          value={newVariant.price}
                          onChange={(e) => setNewVariant((f) => ({ ...f, price: e.target.value }))}
                          placeholder="220.00"
                          className="w-24 rounded-md border border-line px-2 py-1 font-sans text-xs"
                        />
                        <button
                          type="submit"
                          className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                        >
                          Add
                        </button>
                      </form>
                    </div>

                    {/* Add-ons */}
                    <div>
                      <p className="mb-2 font-sans text-sm font-medium text-ink">
                        Add-ons <span className="font-normal text-slate-light">(optional extras)</span>
                      </p>
                      <div className="mb-2 space-y-1">
                        {addons.map((a) => (
                          <div key={a.id} className="flex items-center justify-between font-sans text-sm">
                            <span>
                              {a.name} — {a.priceCents === 0 ? "Free" : `+${rupees(a.priceCents)}`}
                            </span>
                            <button
                              onClick={() => handleDeleteAddon(item.id, a.id)}
                              className="text-xs text-danger hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        {addons.length === 0 && (
                          <p className="font-sans text-xs text-slate-light">No add-ons yet.</p>
                        )}
                      </div>
                      <form onSubmit={(e) => handleAddAddon(item.id, e)} className="flex gap-2">
                        <input
                          value={newAddon.name}
                          onChange={(e) => setNewAddon((f) => ({ ...f, name: e.target.value }))}
                          placeholder="Extra shot"
                          className="w-28 rounded-md border border-line px-2 py-1 font-sans text-xs"
                        />
                        <input
                          type="number"
                          step="0.01"
                          value={newAddon.price}
                          onChange={(e) => setNewAddon((f) => ({ ...f, price: e.target.value }))}
                          placeholder="30.00"
                          className="w-24 rounded-md border border-line px-2 py-1 font-sans text-xs"
                        />
                        <button
                          type="submit"
                          className="rounded-md border border-line px-2.5 py-1 font-sans text-xs text-ink hover:bg-paper"
                        >
                          Add
                        </button>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {visibleItems.length === 0 && (
              <p className="font-sans text-sm text-slate">No items in this category yet.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
