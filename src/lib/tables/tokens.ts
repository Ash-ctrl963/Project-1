import { randomBytes } from "node:crypto";

/**
 * 24 random bytes (192 bits) base64url-encoded -- long and unguessable
 * enough that it's safe to embed directly in a public QR code URL, unlike
 * the table's internal database id.
 */
export function generateTableToken(): string {
  return randomBytes(24).toString("base64url");
}

export function buildOrderingUrl(restaurantSlug: string, tableToken: string): string {
  const base = process.env.APP_BASE_URL ?? "http://localhost:3000";
  return `${base}/order/${restaurantSlug}/${tableToken}`;
}
