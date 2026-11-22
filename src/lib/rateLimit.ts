/**
 * Fixed-window, in-memory rate limiter.
 *
 * Deliberately simple for Phase 1: this process holds the counters, which
 * is correct for a single dev/staging instance but NOT sufficient once the
 * app runs as more than one instance behind a load balancer -- at that
 * point this must move to a shared store (Redis, e.g. via a sliding-window
 * or token-bucket algorithm) so limits are enforced across instances. That
 * migration is called out again in ARCHITECTURE.md's security section.
 */

interface Bucket {
  count: number;
  windowStartMs: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  key: string,
  { limit, windowSeconds }: { limit: number; windowSeconds: number }
): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const existing = buckets.get(key);

  if (!existing || now - existing.windowStartMs >= windowMs) {
    buckets.set(key, { count: 1, windowStartMs: now });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }

  if (existing.count >= limit) {
    const retryAfterSeconds = Math.ceil(
      (existing.windowStartMs + windowMs - now) / 1000
    );
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  existing.count += 1;
  return { allowed: true, remaining: limit - existing.count, retryAfterSeconds: 0 };
}

/** Test-only: clears all counters so tests don't bleed into each other. */
export function __resetRateLimitsForTests(): void {
  buckets.clear();
}
