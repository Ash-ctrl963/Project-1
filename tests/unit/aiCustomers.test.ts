import { describe, it, expect } from "vitest";
import { profileCustomer, summariseProfiles } from "@/lib/ai/customerInsights";
import { findDeclining, findPromotionCandidates } from "@/lib/ai/menuInsights";
import { getInventoryIntelligence } from "@/lib/ai/inventory";

const NOW = new Date("2026-10-12T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);

describe("customer profiles", () => {
  it("one order: NEW within 30 days, ONE_TIME after, and no churn prediction", () => {
    const fresh = profileCustomer({ customerId: "a", name: null, orderTimes: [daysAgo(5)], totalSpentCents: 20000 }, NOW);
    expect(fresh.segment).toBe("NEW");
    expect(fresh.churnRisk).toBeNull();
    expect(fresh.predictedNext90DaysCents).toBeNull();
    const old = profileCustomer({ customerId: "b", name: null, orderTimes: [daysAgo(60)], totalSpentCents: 20000 }, NOW);
    expect(old.segment).toBe("ONE_TIME");
  });

  it("a weekly regular who is on schedule is REGULAR/LOYAL with low churn", () => {
    const times = [35, 28, 21, 14, 7, 1].map(daysAgo);
    const p = profileCustomer({ customerId: "c", name: "R", orderTimes: times, totalSpentCents: 120000 }, NOW);
    expect(p.segment).toBe("LOYAL"); // 6 orders
    expect(p.typicalGapDays).toBeCloseTo(6.8, 1);
    expect(p.churnRisk).toBeLessThan(0.1);
    expect(p.predictedNext90DaysCents).toBeGreaterThan(0);
  });

  it("goes AT_RISK when well past their own usual gap, then LOST", () => {
    const weekly = [70, 63, 56, 49, 42].map(daysAgo); // last visit 42 days ago, gap 7d -> 6x
    const lost = profileCustomer({ customerId: "d", name: null, orderTimes: weekly, totalSpentCents: 50000 }, NOW);
    expect(lost.segment).toBe("LOST");
    const slipping = [40, 33, 26, 19, 12].map(daysAgo); // 12 days since, gap 7 -> 1.7x? use 16
    const late = profileCustomer({ customerId: "e", name: null, orderTimes: [44, 37, 30, 23, 16].map(daysAgo), totalSpentCents: 50000 }, NOW);
    expect(late.segment).toBe("AT_RISK"); // 16d > 2*7d, < 4*7d
    expect(late.churnRisk).toBeGreaterThan(0.5);
    expect(slipping.length).toBe(5);
  });

  it("floors the gap so same-day repeat orders don't read as a daily habit", () => {
    const p = profileCustomer(
      { customerId: "f", name: null, orderTimes: [daysAgo(10), new Date(daysAgo(10).getTime() + 3600000)], totalSpentCents: 10000 },
      NOW
    );
    expect(p.typicalGapDays).toBe(1);
  });

  it("summarises segments and ranks at-risk by value", () => {
    const mk = (id: string, ds: number[], spend: number) =>
      profileCustomer({ customerId: id, name: id, orderTimes: ds.map(daysAgo), totalSpentCents: spend }, NOW);
    const s = summariseProfiles([
      mk("low", [44, 37, 30, 23, 16], 10000),
      mk("high", [44, 37, 30, 23, 16], 90000),
      mk("new", [2], 5000),
    ]);
    expect(s.segments.AT_RISK).toBe(2);
    expect(s.atRisk.map((p) => p.customerId)).toEqual(["high", "low"]);
    expect(s.repeatRate).toBeCloseTo(2 / 3, 5);
    expect(s.disclaimer).toMatch(/not predictions from a trained model/);
  });
});

describe("menu insights (pure parts)", () => {
  const it_ = (id: string, qty: number) => ({ menuItemId: id, name: id, qty, revenueCents: qty * 100 });

  it("flags only sharp drops with a meaningful base", () => {
    const out = findDeclining(
      [it_("a", 4), it_("b", 9), it_("c", 1)],
      [it_("a", 10), it_("b", 10), it_("c", 3), it_("gone", 8)]
    );
    expect(out.map((d) => d.menuItemId)).toEqual(["gone", "a"]); // c ignored: base < 5; b only -10%
    expect(out[0]).toMatchObject({ previousQty: 8, currentQty: 0, changePct: -100 });
  });

  it("promotion candidates are the bottom quartile, excluding new or unavailable items", () => {
    const old = new Date("2026-01-01");
    const items = [
      { menuItemId: "a", name: "A", qty: 0, createdAt: old, isAvailable: true },
      { menuItemId: "b", name: "B", qty: 10, createdAt: old, isAvailable: true },
      { menuItemId: "c", name: "C", qty: 20, createdAt: old, isAvailable: true },
      { menuItemId: "d", name: "D", qty: 30, createdAt: old, isAvailable: true },
      { menuItemId: "e", name: "E", qty: 0, createdAt: new Date("2026-10-10"), isAvailable: true }, // too new
      { menuItemId: "f", name: "F", qty: 0, createdAt: old, isAvailable: false }, // sold out
    ];
    const out = findPromotionCandidates(items, new Date("2026-10-12"));
    expect(out.map((i) => i.menuItemId)).toEqual(["a"]);
    expect(out[0]!.reason).toMatch(/bottom quarter/);
  });

  it("says nothing when the menu is too small to rank", () => {
    expect(findPromotionCandidates([{ menuItemId: "a", name: "A", qty: 0, createdAt: new Date("2026-01-01"), isAvailable: true }])).toEqual([]);
  });
});

describe("inventory intelligence", () => {
  it("states it is not connected and never invents predictions", () => {
    const inv = getInventoryIntelligence();
    expect(inv.status).toBe("NOT_CONNECTED");
    expect(inv.message).toMatch(/Nothing is estimated/);
    expect(Object.keys(inv)).not.toContain("predictions");
  });
});
