import { describe, it, expect, beforeEach } from "vitest";
import { checkRateLimit, __resetRateLimitsForTests } from "@/lib/rateLimit";

describe("checkRateLimit", () => {
  beforeEach(() => {
    __resetRateLimitsForTests();
  });

  it("allows requests up to the limit", () => {
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit("key", { limit: 5, windowSeconds: 60 }).allowed).toBe(true);
    }
  });

  it("blocks the request once the limit is exceeded", () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit("key", { limit: 5, windowSeconds: 60 });
    }
    const result = checkRateLimit("key", { limit: 5, windowSeconds: 60 });
    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("tracks separate keys independently", () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit("key-a", { limit: 5, windowSeconds: 60 });
    }
    expect(checkRateLimit("key-a", { limit: 5, windowSeconds: 60 }).allowed).toBe(false);
    expect(checkRateLimit("key-b", { limit: 5, windowSeconds: 60 }).allowed).toBe(true);
  });
});
