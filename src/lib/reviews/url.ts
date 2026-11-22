import { createHmac } from "node:crypto";

/**
 * Review-link handling for the post-order flow (spec: "easy to replace the
 * placeholder with an external review URL later").
 *
 * The restaurant stores ONE https URL for its review app. When an eligible
 * guest taps "Leave a review", the server redirects to that URL with a few
 * query parameters describing the order. The destination is always the
 * stored URL -- never anything from the request -- so this can't be used as
 * an open redirect.
 */

export class InvalidReviewUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidReviewUrlError";
  }
}

const MAX_LENGTH = 500;

/**
 * Normalises and validates an owner-supplied review URL. Returns the
 * canonical string or throws InvalidReviewUrlError.
 *
 * https only (plain http is allowed solely for localhost outside production,
 * for local testing of the external app); no embedded credentials; no
 * javascript:/data: or other schemes.
 */
export function validateReviewUrl(
  raw: string,
  env: { NODE_ENV?: string } = process.env
): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new InvalidReviewUrlError("Enter a URL");
  if (trimmed.length > MAX_LENGTH) throw new InvalidReviewUrlError("That URL is too long");

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new InvalidReviewUrlError("That doesn't look like a valid URL");
  }
  if (url.username || url.password) {
    throw new InvalidReviewUrlError("The URL must not contain a username or password");
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  const httpOk = url.protocol === "http:" && isLocal && env.NODE_ENV !== "production";
  if (url.protocol !== "https:" && !httpOk) {
    throw new InvalidReviewUrlError("The URL must start with https://");
  }
  if (!url.hostname) throw new InvalidReviewUrlError("The URL needs a host name");
  return url.toString();
}

export interface ReviewLinkOrder {
  restaurantSlug: string;
  orderNumber: string;
  placedAt: Date;
}

/**
 * HMAC over the fields the external app receives, so it can confirm a review
 * request came from a genuine order of this platform (and wasn't hand-typed).
 * Order numbers restart daily, so the placement time is part of the identity.
 *
 * To verify on the receiving side:
 *   hex(HMAC_SHA256(secret, `${restaurant}\n${order}\n${placed}`)) === sig
 */
export function signReviewLink(
  secret: string,
  { restaurantSlug, orderNumber, placedAt }: ReviewLinkOrder
): string {
  const placed = Math.floor(placedAt.getTime() / 1000);
  return createHmac("sha256", secret)
    .update(`${restaurantSlug}\n${orderNumber}\n${placed}`)
    .digest("hex");
}

/**
 * Builds the final redirect URL: the stored base URL (existing query string
 * preserved) plus restaurant / order / placed (unix seconds) and, when
 * REVIEW_LINK_SIGNING_SECRET is set, sig.
 *
 * Deliberately NOT included: the order tracking token (a credential for the
 * order page), customer name, phone, email, or amounts -- the third party
 * gets only what it needs to attach a review to an order.
 */
export function buildReviewLink(
  baseUrl: string,
  order: ReviewLinkOrder,
  signingSecret: string | undefined = process.env.REVIEW_LINK_SIGNING_SECRET
): string {
  const url = new URL(baseUrl);
  url.searchParams.set("restaurant", order.restaurantSlug);
  url.searchParams.set("order", order.orderNumber);
  url.searchParams.set("placed", String(Math.floor(order.placedAt.getTime() / 1000)));
  if (signingSecret) url.searchParams.set("sig", signReviewLink(signingSecret, order));
  return url.toString();
}
