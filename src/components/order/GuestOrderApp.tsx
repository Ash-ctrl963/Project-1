"use client";

import { StaffRequestButton } from "@/components/order/StaffRequestButton";
import { useEffect, useMemo, useState } from "react";

interface GuestVariant {
  id: string;
  name: string;
  priceCents: number;
  isDefault: boolean;
}

interface GuestAddon {
  id: string;
  name: string;
  priceCents: number;
}

interface GuestItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  imageUrl: string | null;
  isVegetarian: boolean;
  dietaryTags: string[];
  isAvailable: boolean;
  isPopular: boolean;
  prepTimeMinutes: number | null;
  variants: GuestVariant[];
  addons: GuestAddon[];
}

interface GuestCategory {
  id: string;
  name: string;
  description: string | null;
  items: GuestItem[];
}

interface CartLine {
  cartLineId: string;
  menuItemId: string;
  name: string;
  variantId: string | null;
  variantName: string | null;
  addonIds: string[];
  addonNames: string[];
  quantity: number;
  notes: string;
  unitPriceCents: number;
}

interface PricedCartResponse {
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  totalCents: number;
  coupon: { code: string; discountCents: number } | null;
  couponError: string | null;
}

function rupees(cents: number): string {
  return `₹${(cents / 100).toFixed(2)}`;
}

function makeLineId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function GuestOrderApp({
  slug,
  tableToken,
  restaurantName,
  branchName,
  tableName,
  initialCategories,
  paymentsEnabled,
  reviewAfterOrder,
}: {
  slug: string;
  tableToken: string;
  restaurantName: string;
  branchName: string;
  tableName: string;
  initialCategories: GuestCategory[];
  /** True when Razorpay is configured; checkout then continues straight into payment. */
  paymentsEnabled: boolean;
  /** Restaurant sends guests to its review app right after ordering (pay-at-table path). */
  reviewAfterOrder: boolean;
}) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeItem, setActiveItem] = useState<GuestItem | null>(null);
  const [modalVariantId, setModalVariantId] = useState<string | null>(null);
  const [modalAddonIds, setModalAddonIds] = useState<string[]>([]);
  const [modalQty, setModalQty] = useState(1);
  const [modalNotes, setModalNotes] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [appliedCouponCode, setAppliedCouponCode] = useState<string | null>(null);
  const [pricing, setPricing] = useState<PricedCartResponse | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [placing, setPlacing] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const cartCount = cart.reduce((sum, l) => sum + l.quantity, 0);
  // Shown instantly while the authoritative server total is (re)computing --
  // never what's actually charged. The server always has the final say (see
  // src/lib/guest/cart.ts).
  const localEstimateCents = useMemo(
    () => cart.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0),
    [cart]
  );

  function openItem(item: GuestItem) {
    if (!item.isAvailable) return;
    setActiveItem(item);
    setModalVariantId(item.variants.find((v) => v.isDefault)?.id ?? item.variants[0]?.id ?? null);
    setModalAddonIds([]);
    setModalQty(1);
    setModalNotes("");
  }

  function toggleModalAddon(addonId: string) {
    setModalAddonIds((prev) =>
      prev.includes(addonId) ? prev.filter((id) => id !== addonId) : [...prev, addonId]
    );
  }

  function addActiveItemToCart() {
    if (!activeItem) return;
    if (activeItem.variants.length > 0 && !modalVariantId) return;

    const variant = activeItem.variants.find((v) => v.id === modalVariantId) ?? null;
    const chosenAddons = activeItem.addons.filter((a) => modalAddonIds.includes(a.id));
    const unitPriceCents =
      (variant ? variant.priceCents : activeItem.priceCents) +
      chosenAddons.reduce((sum, a) => sum + a.priceCents, 0);

    setCart((prev) => [
      ...prev,
      {
        cartLineId: makeLineId(),
        menuItemId: activeItem.id,
        name: activeItem.name,
        variantId: variant?.id ?? null,
        variantName: variant?.name ?? null,
        addonIds: chosenAddons.map((a) => a.id),
        addonNames: chosenAddons.map((a) => a.name),
        quantity: modalQty,
        notes: modalNotes.trim(),
        unitPriceCents,
      },
    ]);
    setActiveItem(null);
    setCartOpen(true);
  }

  function removeLine(cartLineId: string) {
    setCart((prev) => prev.filter((l) => l.cartLineId !== cartLineId));
  }

  function setLineQty(cartLineId: string, quantity: number) {
    setCart((prev) =>
      prev.map((l) => (l.cartLineId === cartLineId ? { ...l, quantity: Math.max(1, quantity) } : l))
    );
  }

  // Re-prices against the server on every cart or coupon change -- debounced
  // so rapid qty clicks don't fire a request per click. This is the only
  // place a total is ever shown as authoritative; localEstimateCents above
  // is purely a same-tick placeholder.
  useEffect(() => {
    if (cart.length === 0) {
      setPricing(null);
      setPricingError(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPricingLoading(true);
      try {
        const res = await fetch(`/api/order/${slug}/cart`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            tableToken,
            items: cart.map((l) => ({
              menuItemId: l.menuItemId,
              variantId: l.variantId ?? undefined,
              addonIds: l.addonIds,
              quantity: l.quantity,
              notes: l.notes || undefined,
            })),
            couponCode: appliedCouponCode ?? undefined,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPricingError(body?.error?.message ?? "Could not price your cart");
          setPricing(null);
          return;
        }
        setPricingError(null);
        setPricing(body.data as PricedCartResponse);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setPricingError("Could not reach the server -- check your connection");
        }
      } finally {
        setPricingLoading(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, appliedCouponCode, slug, tableToken]);

  function applyCoupon() {
    setAppliedCouponCode(couponInput.trim() || null);
  }

  /**
   * Sends ids and quantities only -- exactly the same shape as the pricing
   * call. The total the guest just saw is never transmitted; the server
   * recomputes it, so what's charged can't be influenced from here.
   */
  async function placeOrder() {
    setCheckoutError(null);
    setPlacing(true);
    try {
      const res = await fetch(`/api/order/${slug}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableToken,
          items: cart.map((l) => ({
            menuItemId: l.menuItemId,
            variantId: l.variantId ?? undefined,
            addonIds: l.addonIds,
            quantity: l.quantity,
            notes: l.notes || undefined,
          })),
          couponCode: appliedCouponCode ?? undefined,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCheckoutError(body?.error?.message ?? "Could not place your order");
        return;
      }
      // The tracking token is only ever returned here, at creation. Hand the
      // guest straight to their tracking page so they don't have to keep it.
      // With online payments on, ?pay=1 makes the tracking page open the
      // payment sheet immediately, so ordering and paying is one flow from
      // the table without the guest hunting for a button.
      const trackingToken = body.data.order.trackingToken as string;
      window.location.href = paymentsEnabled
        ? `/order/track/${trackingToken}?pay=1`
        : reviewAfterOrder
          ? `/order/track/${trackingToken}/review`
          : `/order/track/${trackingToken}`;
    } catch {
      setCheckoutError("Could not reach the server -- check your connection");
    } finally {
      setPlacing(false);
    }
  }

  return (
    <div className="min-h-screen bg-paper font-sans text-ink">
      <header className="border-b border-line bg-white px-6 py-5">
        <h1 className="font-display text-2xl text-ink">{restaurantName}</h1>
        <p className="text-sm text-slate-light">
          {branchName} &middot; {tableName}
        </p>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-6 pb-28">
        {initialCategories.length === 0 && (
          <p className="text-slate">This menu doesn&apos;t have anything available right now.</p>
        )}

        {initialCategories.map((category) => (
          <section key={category.id} className="mb-8">
            <h2 className="mb-1 font-display text-xl text-ink">{category.name}</h2>
            {category.description && (
              <p className="mb-3 text-sm text-slate-light">{category.description}</p>
            )}
            <div className="space-y-3">
              {category.items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => openItem(item)}
                  disabled={!item.isAvailable}
                  className={`flex w-full items-start justify-between rounded-lg border border-line bg-white px-4 py-3 text-left ${
                    item.isAvailable ? "hover:border-accent" : "cursor-not-allowed opacity-50"
                  }`}
                >
                  <div>
                    <p className="font-medium text-ink">
                      {item.name}
                      {item.isPopular && (
                        <span className="ml-2 rounded-full bg-accent-dim px-2 py-0.5 text-xs text-accent-deep">
                          Popular
                        </span>
                      )}
                      {!item.isAvailable && (
                        <span className="ml-2 rounded-full bg-paper px-2 py-0.5 text-xs text-slate-light">
                          Sold out today
                        </span>
                      )}
                    </p>
                    {item.description && (
                      <p className="mt-0.5 max-w-md text-sm text-slate-light">{item.description}</p>
                    )}
                  </div>
                  <p className="whitespace-nowrap pl-4 font-medium text-ink">
                    {rupees(item.priceCents)}
                  </p>
                </button>
              ))}
            </div>
          </section>
        ))}
      </main>

      {/* Bottom cart bar */}
      {cartCount > 0 && (
        <button
          onClick={() => setCartOpen(true)}
          className="fixed inset-x-0 bottom-0 flex items-center justify-between bg-accent px-6 py-4 text-white"
        >
          <span>
            {cartCount} item{cartCount === 1 ? "" : "s"} &middot; {rupees(localEstimateCents)}
          </span>
          <span>View cart</span>
        </button>
      )}

      {/* Item customization modal */}
      {activeItem && (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center">
          <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-xl bg-white p-6 sm:rounded-xl">
            <h3 className="font-display text-xl text-ink">{activeItem.name}</h3>
            {activeItem.description && (
              <p className="mt-1 text-sm text-slate-light">{activeItem.description}</p>
            )}

            {activeItem.variants.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-sm font-medium text-ink">Choose one</p>
                <div className="space-y-2">
                  {activeItem.variants.map((v) => (
                    <label key={v.id} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="variant"
                          checked={modalVariantId === v.id}
                          onChange={() => setModalVariantId(v.id)}
                        />
                        {v.name}
                      </span>
                      <span className="text-slate">{rupees(v.priceCents)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {activeItem.addons.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-sm font-medium text-ink">Add-ons</p>
                <div className="space-y-2">
                  {activeItem.addons.map((a) => (
                    <label key={a.id} className="flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={modalAddonIds.includes(a.id)}
                          onChange={() => toggleModalAddon(a.id)}
                        />
                        {a.name}
                      </span>
                      <span className="text-slate">+{rupees(a.priceCents)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4">
              <label className="mb-1 block text-sm font-medium text-ink">
                Notes for the kitchen (optional)
              </label>
              <input
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                maxLength={300}
                className="w-full rounded-md border border-line px-3 py-2 text-sm"
                placeholder="e.g. less spicy"
              />
            </div>

            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                className="h-8 w-8 rounded-full border border-line text-ink"
              >
                −
              </button>
              <span className="w-6 text-center">{modalQty}</span>
              <button
                onClick={() => setModalQty((q) => Math.min(50, q + 1))}
                className="h-8 w-8 rounded-full border border-line text-ink"
              >
                +
              </button>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={() => setActiveItem(null)}
                className="flex-1 rounded-md border border-line py-2 text-sm text-slate"
              >
                Cancel
              </button>
              <button
                onClick={addActiveItemToCart}
                disabled={activeItem.variants.length > 0 && !modalVariantId}
                className="flex-1 rounded-md bg-accent py-2 text-sm text-white disabled:opacity-50"
              >
                Add to order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cart panel */}
      {cartOpen && (
        <div className="fixed inset-0 z-20 flex justify-end bg-black/40">
          <div className="flex h-full w-full max-w-sm flex-col bg-white p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-xl text-ink">Your order</h3>
              <button onClick={() => setCartOpen(false)} className="text-slate-light">
                Close
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto">
              {cart.length === 0 && <p className="text-sm text-slate-light">Your cart is empty.</p>}
              {cart.map((line) => (
                <div key={line.cartLineId} className="border-b border-line pb-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-medium text-ink">{line.name}</p>
                      {line.variantName && (
                        <p className="text-xs text-slate-light">{line.variantName}</p>
                      )}
                      {line.addonNames.length > 0 && (
                        <p className="text-xs text-slate-light">+ {line.addonNames.join(", ")}</p>
                      )}
                      {line.notes && <p className="text-xs italic text-slate-light">{line.notes}</p>}
                    </div>
                    <p className="text-sm text-ink">{rupees(line.unitPriceCents * line.quantity)}</p>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      onClick={() => setLineQty(line.cartLineId, line.quantity - 1)}
                      className="h-6 w-6 rounded-full border border-line text-xs text-ink"
                    >
                      −
                    </button>
                    <span className="text-sm">{line.quantity}</span>
                    <button
                      onClick={() => setLineQty(line.cartLineId, line.quantity + 1)}
                      className="h-6 w-6 rounded-full border border-line text-xs text-ink"
                    >
                      +
                    </button>
                    <button
                      onClick={() => removeLine(line.cartLineId)}
                      className="ml-auto text-xs text-danger"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {cart.length > 0 && (
              <div className="mt-4 border-t border-line pt-4">
                <div className="mb-3 flex gap-2">
                  <input
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="Coupon code"
                    className="flex-1 rounded-md border border-line px-3 py-2 text-sm"
                  />
                  <button
                    onClick={applyCoupon}
                    className="rounded-md border border-line px-3 py-2 text-sm text-ink"
                  >
                    Apply
                  </button>
                </div>

                {pricingError && <p className="mb-2 text-xs text-danger">{pricingError}</p>}
                {pricing?.couponError && (
                  <p className="mb-2 text-xs text-danger">{pricing.couponError}</p>
                )}
                {pricing?.coupon && (
                  <p className="mb-2 text-xs text-accent-deep">
                    {pricing.coupon.code} applied: -{rupees(pricing.coupon.discountCents)}
                  </p>
                )}

                <div className="space-y-1 text-sm text-slate">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{rupees(pricing?.subtotalCents ?? localEstimateCents)}</span>
                  </div>
                  {pricing && pricing.discountCents > 0 && (
                    <div className="flex justify-between text-accent-deep">
                      <span>Discount</span>
                      <span>-{rupees(pricing.discountCents)}</span>
                    </div>
                  )}
                  {pricing && pricing.taxCents > 0 && (
                    <div className="flex justify-between">
                      <span>Tax</span>
                      <span>{rupees(pricing.taxCents)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-1 text-base font-medium text-ink">
                    <span>Total</span>
                    <span>
                      {pricingLoading
                        ? "Calculating..."
                        : rupees(pricing?.totalCents ?? localEstimateCents)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 space-y-2">
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Your name (optional)"
                    aria-label="Your name, optional"
                    className="w-full rounded-md border border-line px-3 py-2 text-sm"
                  />
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Phone (optional)"
                    aria-label="Your phone number, optional"
                    inputMode="tel"
                    className="w-full rounded-md border border-line px-3 py-2 text-sm"
                  />
                </div>

                {checkoutError && (
                  <p role="alert" className="mt-2 text-xs text-danger">
                    {checkoutError}
                  </p>
                )}

                <button
                  onClick={placeOrder}
                  disabled={placing || pricingLoading || cart.length === 0}
                  className="mt-3 w-full rounded-md bg-accent py-3 text-sm font-medium text-white disabled:opacity-50"
                >
                  {placing
                    ? "Placing order..."
                    : paymentsEnabled
                      ? "Place order & pay"
                      : "Place order"}
                </button>
                <p className="mt-2 text-center text-xs text-slate-light">
                  {paymentsEnabled
                    ? "You'll pay securely on the next screen, or you can pay at the table."
                    : "Pay at the table when you're ready."}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      <StaffRequestButton source={{ kind: "table", slug, tableToken }} />
    </div>
  );
}
