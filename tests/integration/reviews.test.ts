import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import { placeOrder, updateOrderStatus, OrderNotFoundError } from "@/lib/orders/service";
import {
  resolveReviewDestination,
  setReviewUrl,
  getReviewUrl,
  isReviewEligible,
  getPostOrderReviewPlan,
  getReviewSettings,
  shouldRedirectOnOrder,
} from "@/lib/reviews/service";
import { InvalidReviewUrlError } from "@/lib/reviews/url";

async function seed(overrides?: { email?: string; name?: string }) {
  const { user, restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: overrides?.email ?? "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: overrides?.name ?? "Bistro One",
  });
  const t = await createTable(restaurant.id, { branchId: branch.id, name: "T1" });
  const cat = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: cat.id,
    name: "Espresso",
    priceCents: 10000,
    taxRateBasisPoints: 0,
  } as never);
  const placed = await placeOrder(restaurant.slug, {
    tableToken: t.activeToken!.token,
    items: [{ menuItemId: item.id, addonIds: [], quantity: 1 }],
  });
  const actor = { userId: user.id, role: "RESTAURANT_OWNER" as const };
  return { user, restaurant, placed, actor };
}

describe("review eligibility", () => {
  it("only paid or served/completed orders qualify; cancelled/refunded never", () => {
    expect(isReviewEligible("PENDING", "UNPAID")).toBe(false);
    expect(isReviewEligible("CONFIRMED", "UNPAID")).toBe(false);
    expect(isReviewEligible("PREPARING", "UNPAID")).toBe(false);
    expect(isReviewEligible("PAID", "PAID")).toBe(true);
    expect(isReviewEligible("SERVED", "UNPAID")).toBe(true); // pay-at-table, meal served
    expect(isReviewEligible("COMPLETED", "UNPAID")).toBe(true);
    expect(isReviewEligible("CANCELLED", "PAID")).toBe(false);
    expect(isReviewEligible("REFUNDED", "REFUNDED")).toBe(false);
  });
});

describe("resolving where 'Leave a review' goes", () => {
  beforeEach(resetDatabase);

  it("is not eligible while the order is still pending", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe");
    expect(await resolveReviewDestination(s.placed.trackingToken)).toEqual({ kind: "not_eligible" });
  });

  it("shows the placeholder when no review URL is configured", async () => {
    const s = await seed();
    await updateOrderStatus(s.restaurant.id, s.placed.id, "PAID", s.actor);
    expect(await resolveReviewDestination(s.placed.trackingToken)).toEqual({ kind: "placeholder" });
  });

  it("redirects to the configured external URL with order identity once paid", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe");
    await updateOrderStatus(s.restaurant.id, s.placed.id, "PAID", s.actor);
    const dest = await resolveReviewDestination(s.placed.trackingToken);
    expect(dest.kind).toBe("external");
    if (dest.kind !== "external") return;
    const url = new URL(dest.url);
    expect(url.origin + url.pathname).toBe("https://reviews.example.com/cafe");
    expect(url.searchParams.get("restaurant")).toBe(s.restaurant.slug);
    expect(url.searchParams.get("order")).toBe(s.placed.orderNumber);
    // The tracking token is a credential for the order page; it must not leak.
    expect(dest.url).not.toContain(s.placed.trackingToken);
  });

  it("is eligible after the meal is served even if paid at the table", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe");
    for (const st of ["CONFIRMED", "PREPARING", "READY", "SERVED"] as const) {
      await updateOrderStatus(s.restaurant.id, s.placed.id, st, s.actor);
    }
    expect((await resolveReviewDestination(s.placed.trackingToken)).kind).toBe("external");
  });

  it("is not eligible once cancelled", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe");
    await updateOrderStatus(s.restaurant.id, s.placed.id, "CANCELLED", s.actor);
    expect(await resolveReviewDestination(s.placed.trackingToken)).toEqual({ kind: "not_eligible" });
  });

  it("an unknown tracking token is a not-found, not a redirect", async () => {
    await seed();
    await expect(resolveReviewDestination("x".repeat(32))).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it("each restaurant's guests are sent only to their own restaurant's URL", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await setReviewUrl(a.restaurant.id, "https://a-reviews.example.com/");
    await setReviewUrl(b.restaurant.id, "https://b-reviews.example.com/");
    await updateOrderStatus(a.restaurant.id, a.placed.id, "PAID", a.actor);
    await updateOrderStatus(b.restaurant.id, b.placed.id, "PAID", b.actor);
    const da = await resolveReviewDestination(a.placed.trackingToken);
    const db_ = await resolveReviewDestination(b.placed.trackingToken);
    expect(da.kind === "external" && new URL(da.url).host).toBe("a-reviews.example.com");
    expect(db_.kind === "external" && new URL(db_.url).host).toBe("b-reviews.example.com");
  });
});

describe("saving the review URL", () => {
  beforeEach(resetDatabase);

  it("stores a valid URL, and clears it with null or empty", async () => {
    const s = await seed();
    expect(await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe")).toBe(
      "https://reviews.example.com/cafe"
    );
    expect(await getReviewUrl(s.restaurant.id)).toBe("https://reviews.example.com/cafe");
    expect(await setReviewUrl(s.restaurant.id, "   ")).toBeNull();
    expect(await getReviewUrl(s.restaurant.id)).toBeNull();
  });

  it("rejects dangerous or malformed URLs and leaves the old value intact", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://reviews.example.com/cafe");
    await expect(setReviewUrl(s.restaurant.id, "javascript:alert(1)")).rejects.toBeInstanceOf(InvalidReviewUrlError);
    await expect(setReviewUrl(s.restaurant.id, "http://insecure.example.com")).rejects.toBeInstanceOf(InvalidReviewUrlError);
    expect(await getReviewUrl(s.restaurant.id)).toBe("https://reviews.example.com/cafe");
  });

  it("changing one restaurant's URL never touches another's", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await setReviewUrl(a.restaurant.id, "https://a.example.com/");
    expect(await getReviewUrl(b.restaurant.id)).toBeNull();
  });
});

describe("redirect right after ordering (restaurant opt-in)", () => {
  beforeEach(resetDatabase);

  it("is off by default: a pending order still isn't sent to review", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://nfc-review-app-gamma.vercel.app/review");
    expect(await resolveReviewDestination(s.placed.trackingToken)).toEqual({ kind: "not_eligible" });
    const plan = await getPostOrderReviewPlan(s.placed.trackingToken);
    expect(plan).toMatchObject({ eligible: false, autoRedirect: false });
  });

  it("when on, a freshly placed order goes straight to the configured review app", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://nfc-review-app-gamma.vercel.app/review", true);
    const dest = await resolveReviewDestination(s.placed.trackingToken);
    expect(dest.kind).toBe("external");
    if (dest.kind !== "external") return;
    const url = new URL(dest.url);
    expect(url.origin + url.pathname).toBe("https://nfc-review-app-gamma.vercel.app/review");
    expect(url.searchParams.get("restaurant")).toBe(s.restaurant.slug);
    expect(url.searchParams.get("order")).toBe(s.placed.orderNumber);
    expect(dest.url).not.toContain(s.placed.trackingToken);
    expect(await getPostOrderReviewPlan(s.placed.trackingToken)).toMatchObject({ autoRedirect: true });
  });

  it("never applies to cancelled or refunded orders, even when on", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://nfc-review-app-gamma.vercel.app/review", true);
    await updateOrderStatus(s.restaurant.id, s.placed.id, "CANCELLED", s.actor);
    expect(await resolveReviewDestination(s.placed.trackingToken)).toEqual({ kind: "not_eligible" });
    expect(await getPostOrderReviewPlan(s.placed.trackingToken)).toMatchObject({ autoRedirect: false });
  });

  it("clearing the URL switches the redirect off so nothing points nowhere", async () => {
    const s = await seed();
    await setReviewUrl(s.restaurant.id, "https://nfc-review-app-gamma.vercel.app/review", true);
    await setReviewUrl(s.restaurant.id, null);
    expect(await getReviewSettings(s.restaurant.id)).toEqual({ reviewUrl: null, redirectOnOrder: false });
    // Setting a URL again without mentioning the switch leaves it off.
    await setReviewUrl(s.restaurant.id, "https://nfc-review-app-gamma.vercel.app/review");
    expect((await getReviewSettings(s.restaurant.id)).redirectOnOrder).toBe(false);
  });

  it("shouldRedirectOnOrder needs both a URL and the switch", () => {
    expect(shouldRedirectOnOrder({ reviewUrl: null, reviewRedirectOnOrder: true })).toBe(false);
    expect(shouldRedirectOnOrder({ reviewUrl: "https://x.example.com", reviewRedirectOnOrder: false })).toBe(false);
    expect(shouldRedirectOnOrder({ reviewUrl: "https://x.example.com", reviewRedirectOnOrder: true })).toBe(true);
  });

  it("eligibility helper: onOrderPlaced widens only the paid/served requirement", () => {
    expect(isReviewEligible("PENDING", "UNPAID", { onOrderPlaced: true })).toBe(true);
    expect(isReviewEligible("CANCELLED", "UNPAID", { onOrderPlaced: true })).toBe(false);
    expect(isReviewEligible("PAID", "REFUNDED", { onOrderPlaced: true })).toBe(false);
  });
});
