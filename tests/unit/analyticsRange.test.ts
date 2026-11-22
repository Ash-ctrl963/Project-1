import { describe, it, expect } from "vitest";
import { resolveRange, InvalidRangeError, startOfLocalDay } from "@/lib/analytics/range";
import { normalisePhone } from "@/lib/customers/phone";

// 2026-10-12 20:00 UTC == 2026-10-13 01:30 in Asia/Kolkata (UTC+5:30)
const NOW = new Date("2026-10-12T20:00:00Z");

describe("analytics date ranges (restaurant timezone)", () => {
  it("'today' follows the restaurant's local day, not UTC", () => {
    const r = resolveRange("today", "Asia/Kolkata", { now: NOW });
    expect(r.days).toEqual(["2026-10-13"]);
    expect(r.start.toISOString()).toBe("2026-10-12T18:30:00.000Z"); // local midnight
    expect(r.end.toISOString()).toBe("2026-10-13T18:30:00.000Z");
  });

  it("in UTC the same instant is still the 12th", () => {
    expect(resolveRange("today", "UTC", { now: NOW }).days).toEqual(["2026-10-12"]);
  });

  it("'yesterday' is the previous local day", () => {
    const r = resolveRange("yesterday", "Asia/Kolkata", { now: NOW });
    expect(r.days).toEqual(["2026-10-12"]);
    expect(r.end.toISOString()).toBe("2026-10-12T18:30:00.000Z");
  });

  it("last7 / last30 include today and cover exactly 7 / 30 days", () => {
    const a = resolveRange("last7", "Asia/Kolkata", { now: NOW });
    expect(a.days).toHaveLength(7);
    expect(a.days[0]).toBe("2026-10-07");
    expect(a.days[6]).toBe("2026-10-13");
    expect(resolveRange("last30", "Asia/Kolkata", { now: NOW }).days).toHaveLength(30);
  });

  it("custom is inclusive of both ends and half-open in time", () => {
    const r = resolveRange("custom", "UTC", { from: "2026-10-01", to: "2026-10-03" });
    expect(r.days).toEqual(["2026-10-01", "2026-10-02", "2026-10-03"]);
    expect(r.start.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-10-04T00:00:00.000Z");
  });

  it("rejects bad custom ranges", () => {
    expect(() => resolveRange("custom", "UTC", { from: "nope", to: "2026-10-03" })).toThrow(InvalidRangeError);
    expect(() => resolveRange("custom", "UTC", { from: "2026-10-05", to: "2026-10-03" })).toThrow(InvalidRangeError);
    expect(() => resolveRange("custom", "UTC", { from: "2026-02-31", to: "2026-03-03" })).toThrow(InvalidRangeError);
    expect(() => resolveRange("custom", "UTC", { from: "2024-01-01", to: "2026-01-01" })).toThrow(InvalidRangeError);
  });

  it("handles a DST zone's day length (23h on spring-forward in New York)", () => {
    const start = startOfLocalDay({ y: 2026, m: 3, d: 8 }, "America/New_York");
    const next = startOfLocalDay({ y: 2026, m: 3, d: 9 }, "America/New_York");
    expect((next.getTime() - start.getTime()) / 3600000).toBe(23);
  });
});

describe("phone normalisation", () => {
  it("treats formatting variants as the same number", () => {
    expect(normalisePhone("+91 98765-43210")).toBe("+919876543210");
    expect(normalisePhone("(987) 654 3210")).toBe("9876543210");
  });
  it("rejects junk", () => {
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("")).toBeNull();
    expect(normalisePhone(undefined)).toBeNull();
    expect(normalisePhone("1".repeat(20))).toBeNull();
  });
});
