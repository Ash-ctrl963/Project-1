import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { restaurants, type OrderStatus, type PaymentStatus } from "@/db/schema";
import { getOrderByTrackingToken } from "@/lib/orders/service";
import { buildReviewLink, validateReviewUrl } from "@/lib/reviews/url";

/** A guest may be invited to review once the meal is real: paid or served/completed, never cancelled/refunded. */
export function isReviewEligible(
  status: OrderStatus,
  paymentStatus: PaymentStatus,
  options: { onOrderPlaced?: boolean } = {}
): boolean {
  if (status === "CANCELLED" || status === "REFUNDED" || paymentStatus === "REFUNDED") return false;
  // The restaurant chose to send guests to review as soon as the order exists.
  if (options.onOrderPlaced) return true;
  return paymentStatus === "PAID" || status === "SERVED" || status === "COMPLETED";
}

export type ReviewDestination =
  | { kind: "external"; url: string }
  | { kind: "placeholder" }
  | { kind: "not_eligible" };

/**
 * Where should "Leave a review" go for this order? Resolved entirely on the
 * server from the tracking token; the only URL ever used is the one the
 * restaurant configured.
 */
export async function resolveReviewDestination(trackingToken: string): Promise<ReviewDestination> {
  const { order } = await getOrderByTrackingToken(trackingToken);

  const [restaurant] = await db
    .select({
      slug: restaurants.slug,
      reviewUrl: restaurants.reviewUrl,
      redirectOnOrder: restaurants.reviewRedirectOnOrder,
    })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  const onOrderPlaced = Boolean(restaurant?.reviewUrl && restaurant.redirectOnOrder);
  if (!isReviewEligible(order.status, order.paymentStatus, { onOrderPlaced })) {
    return { kind: "not_eligible" };
  }
  if (!restaurant?.reviewUrl) return { kind: "placeholder" };

  return {
    kind: "external",
    url: buildReviewLink(restaurant.reviewUrl, {
      restaurantSlug: restaurant.slug,
      orderNumber: order.orderNumber,
      placedAt: order.placedAt,
    }),
  };
}

export interface ReviewSettingsValue {
  reviewUrl: string | null;
  redirectOnOrder: boolean;
}

export async function getReviewSettings(restaurantId: string): Promise<ReviewSettingsValue> {
  const [row] = await db
    .select({ reviewUrl: restaurants.reviewUrl, redirectOnOrder: restaurants.reviewRedirectOnOrder })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return { reviewUrl: row?.reviewUrl ?? null, redirectOnOrder: row?.redirectOnOrder ?? false };
}

/** Whether guests of this restaurant go straight to the review app (URL set AND switch on). */
export function shouldRedirectOnOrder(r: { reviewUrl: string | null; reviewRedirectOnOrder: boolean }): boolean {
  return Boolean(r.reviewUrl && r.reviewRedirectOnOrder);
}

export async function getReviewUrl(restaurantId: string): Promise<string | null> {
  const [row] = await db
    .select({ reviewUrl: restaurants.reviewUrl })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  return row?.reviewUrl ?? null;
}

/**
 * Sets (validated) or clears (null / empty) the restaurant's review URL, and
 * optionally the "redirect right after ordering" switch. Clearing the URL also
 * switches the redirect off, so nothing can point at a missing destination.
 */
export async function setReviewUrl(
  restaurantId: string,
  raw: string | null,
  redirectOnOrder?: boolean
): Promise<string | null> {
  const value = raw && raw.trim() ? validateReviewUrl(raw) : null;
  await db
    .update(restaurants)
    .set({
      reviewUrl: value,
      ...(value === null
        ? { reviewRedirectOnOrder: false }
        : redirectOnOrder !== undefined
          ? { reviewRedirectOnOrder: redirectOnOrder }
          : {}),
      updatedAt: new Date(),
    })
    .where(eq(restaurants.id, restaurantId));
  return value;
}

/**
 * Everything the thank-you page needs in one lookup: is this order eligible
 * for the normal (paid/served) review invitation, and should the guest skip
 * the page and go straight to the external review app because the restaurant
 * enabled "redirect right after ordering".
 */
export async function getPostOrderReviewPlan(
  trackingToken: string
): Promise<{ eligible: boolean; autoRedirect: boolean; orderNumber: string }> {
  const { order } = await getOrderByTrackingToken(trackingToken);
  const [restaurant] = await db
    .select({ reviewUrl: restaurants.reviewUrl, redirectOnOrder: restaurants.reviewRedirectOnOrder })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);
  const autoRedirect =
    Boolean(restaurant?.reviewUrl && restaurant.redirectOnOrder) &&
    isReviewEligible(order.status, order.paymentStatus, { onOrderPlaced: true });
  return {
    eligible: isReviewEligible(order.status, order.paymentStatus) || autoRedirect,
    autoRedirect,
    orderNumber: order.orderNumber,
  };
}
