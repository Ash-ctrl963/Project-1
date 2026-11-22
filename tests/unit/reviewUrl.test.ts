import { describe, it, expect } from "vitest";
import { validateReviewUrl, buildReviewLink, signReviewLink, InvalidReviewUrlError } from "@/lib/reviews/url";

const order = { restaurantSlug: "bistro-one", orderNumber: "014", placedAt: new Date("2026-10-12T06:30:00Z") };

describe("validateReviewUrl", () => {
  it("accepts https URLs and normalises them", () => {
    expect(validateReviewUrl("  https://reviews.example.com/my-cafe  ")).toBe("https://reviews.example.com/my-cafe");
  });
  it.each([
    ["javascript:alert(1)"],
    ["data:text/html,<script>1</script>"],
    ["ftp://example.com/x"],
    ["http://example.com/x"],
    ["https://user:pw@example.com/x"],
    ["not a url"],
    [""],
    ["https://" + "a".repeat(600) + ".com"],
  ])("rejects %s", (bad) => {
    expect(() => validateReviewUrl(bad, { NODE_ENV: "production" })).toThrow(InvalidReviewUrlError);
  });
  it("allows http only for localhost outside production", () => {
    expect(validateReviewUrl("http://localhost:4000/r", { NODE_ENV: "development" })).toBe("http://localhost:4000/r");
    expect(() => validateReviewUrl("http://localhost:4000/r", { NODE_ENV: "production" })).toThrow(InvalidReviewUrlError);
    expect(() => validateReviewUrl("http://evil.example.com/r", { NODE_ENV: "development" })).toThrow(InvalidReviewUrlError);
  });
});

describe("buildReviewLink", () => {
  it("adds only order identity params, preserving the existing query", () => {
    const url = new URL(buildReviewLink("https://r.example.com/cafe?lang=en", order, undefined));
    expect(url.searchParams.get("lang")).toBe("en");
    expect(url.searchParams.get("restaurant")).toBe("bistro-one");
    expect(url.searchParams.get("order")).toBe("014");
    expect(url.searchParams.get("placed")).toBe(String(Math.floor(order.placedAt.getTime() / 1000)));
    expect(url.searchParams.has("sig")).toBe(false);
    // Nothing else leaks: exactly these params (+ the preserved one).
    expect([...url.searchParams.keys()].sort()).toEqual(["lang", "order", "placed", "restaurant"]);
  });

  it("signs with HMAC when a secret is configured, and the receiver can verify it", () => {
    const secret = "shared-secret-between-platform-and-review-app";
    const url = new URL(buildReviewLink("https://r.example.com/cafe", order, secret));
    const sig = url.searchParams.get("sig")!;
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(sig).toBe(signReviewLink(secret, order));
    // Any changed field or wrong secret yields a different signature.
    expect(signReviewLink(secret, { ...order, orderNumber: "015" })).not.toBe(sig);
    expect(signReviewLink(secret, { ...order, placedAt: new Date("2026-10-13T06:30:00Z") })).not.toBe(sig);
    expect(signReviewLink("other-secret", order)).not.toBe(sig);
  });

  it("order numbers repeat daily, so the same number on another day signs differently", () => {
    const s = "k".repeat(40);
    expect(signReviewLink(s, order)).not.toBe(
      signReviewLink(s, { ...order, placedAt: new Date("2026-10-13T06:30:00Z") })
    );
  });
});
