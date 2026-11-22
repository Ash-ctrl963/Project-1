import { createHash } from "node:crypto";

/**
 * Refresh tokens are high-entropy (signed JWTs), so a fast cryptographic
 * hash is appropriate here -- unlike passwords, there is no brute-force
 * risk from a fast hash, and we need exact-match lookups by hash to find
 * the corresponding Session row. Only this hash is ever persisted; the raw
 * token lives only in the client's httpOnly cookie.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
