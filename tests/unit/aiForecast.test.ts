import { describe, it, expect } from "vitest";
import { forecastDaily, forecastHourly, weekdayOf, type DailyPoint } from "@/lib/ai/forecast";
import { addDaysToDate, percentile, median, stddev } from "@/lib/ai/stats";
import {
  detectRevenueDayAnomalies,
  detectStaffCancellationAnomalies,
  detectRateAnomaly,
  rateJumped,
} from "@/lib/ai/anomalies";

/** 2026-08-03 is a Monday. Builds `n` ascending days ending the day before `endExclusive`. */
function series(n: number, endDate: string, f: (date: string, i: number) => [number, number]): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let i = n; i >= 1; i--) {
    const date = addDaysToDate(endDate, -i);
    const [revenueCents, orderCount] = f(date, n - i);
    out.push({ date, revenueCents, orderCount });
  }
  return out;
}

describe("stats helpers", () => {
  it("computes percentile, median, stddev", () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(stddev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
    expect(addDaysToDate("2026-02-28", 1)).toBe("2026-03-01");
  });
});

describe("daily sales forecast", () => {
  it("refuses to forecast without enough history", () => {
    const f = forecastDaily(series(10, "2026-10-12", () => [10000, 2]));
    expect(f.status).toBe("insufficient_data");
    const sparse = forecastDaily(series(30, "2026-10-12", (_d, i) => (i % 10 === 0 ? [10000, 2] : [0, 0])));
    expect(sparse.status).toBe("insufficient_data");
  });

  it("learns the weekly shape: busy weekends forecast higher than weekdays", () => {
    const hist = series(42, "2026-10-12", (d) => {
      const w = weekdayOf(d);
      return w === 0 || w === 6 ? [50000, 10] : [20000, 4];
    });
    const f = forecastDaily(hist, 7);
    if (f.status !== "ok") throw new Error("expected ok");
    expect(f.points).toHaveLength(7);
    expect(f.points[0]!.date).toBe("2026-10-12");
    for (const p of f.points) {
      const weekend = p.weekday === 0 || p.weekday === 6;
      expect(p.expectedRevenueCents).toBe(weekend ? 50000 : 20000); // flat history => no trend
      expect(p.expectedOrders).toBe(weekend ? 10 : 4);
      expect(p.lowRevenueCents).toBeLessThanOrEqual(p.expectedRevenueCents);
      expect(p.highRevenueCents).toBeGreaterThanOrEqual(p.expectedRevenueCents);
    }
  });

  it("damps and clamps the recent trend", () => {
    // Last 14 days double the previous 14: raw 2.0 -> clamped 1.3 -> sqrt ~1.14, never 2x.
    const hist = series(28, "2026-10-12", (_d, i) => (i < 14 ? [10000, 2] : [20000, 4]));
    const f = forecastDaily(hist, 1);
    if (f.status !== "ok") throw new Error("expected ok");
    // weekday mean is 15000; x ~1.1402 = ~17103
    expect(f.points[0]!.expectedRevenueCents).toBeGreaterThan(16000);
    expect(f.points[0]!.expectedRevenueCents).toBeLessThan(18000);
  });

  it("never returns a negative lower bound", () => {
    const hist = series(28, "2026-10-12", (_d, i) => (i % 2 ? [100000, 10] : [1000, 1]));
    const f = forecastDaily(hist, 7);
    if (f.status !== "ok") throw new Error("expected ok");
    for (const p of f.points) expect(p.lowRevenueCents).toBeGreaterThanOrEqual(0);
  });
});

describe("hourly demand", () => {
  const window = series(28, "2026-10-12", () => [0, 0]).map((d) => d.date);

  it("needs enough data", () => {
    expect(forecastHourly([{ weekday: 1, hour: 9, orders: 5 }], window).status).toBe("insufficient_data");
  });

  it("ranks the busiest hours per weekday, scaled per occurrence", () => {
    // 4 Mondays in the window; 40 orders at 13:00 -> 10 per Monday.
    const f = forecastHourly(
      [
        { weekday: 1, hour: 13, orders: 40 },
        { weekday: 1, hour: 9, orders: 8 },
        { weekday: 1, hour: 18, orders: 20 },
        { weekday: 1, hour: 15, orders: 4 },
      ],
      window
    );
    if (f.status !== "ok") throw new Error("expected ok");
    const monday = f.points.find((p) => p.weekday === 1)!;
    expect(monday.peakHours.map((h) => h.hour)).toEqual([13, 18, 9]);
    expect(monday.peakHours[0]!.expectedOrders).toBe(10);
  });
});

describe("anomaly detection", () => {
  it("flags a revenue day far outside its weekday's normal, and not ordinary variation", () => {
    const hist = series(56, "2026-10-12", (_d, i) => {
      const base = i % 2 ? 22000 : 18000; // natural variation
      return i === 50 ? [400000, 30] : [base, 3];
    });
    const found = detectRevenueDayAnomalies(hist, 14);
    expect(found).toHaveLength(1);
    expect(found[0]!.type).toBe("REVENUE_DAY");
    expect(found[0]!.requiresHumanReview).toBe(true);
    expect(found[0]!.id).toBe(`revenue-day-${hist[50]!.date}`);
    expect(found[0]!.detail).toMatch(/holiday, closure, event, outage or data problem/);
  });

  it("flags nothing for an ordinary history, or one too short to judge", () => {
    const steady = series(56, "2026-10-12", (_d, i) => [i % 2 ? 22000 : 18000, 3]);
    expect(detectRevenueDayAnomalies(steady, 14)).toEqual([]);
    expect(detectRevenueDayAnomalies(steady.slice(-30), 14)).toEqual([]);
  });

  it("rate jumps need volume, a real absolute rate, and 2x the baseline", () => {
    const o = { factor: 2, minFlagged: 3, minAbsoluteRate: 0.1 };
    expect(rateJumped({ total: 50, flagged: 10 }, { total: 100, flagged: 4 }, o)).toBe(true); // 20% vs 4%
    expect(rateJumped({ total: 50, flagged: 10 }, { total: 100, flagged: 15 }, o)).toBe(false); // 20% vs 15%
    expect(rateJumped({ total: 5, flagged: 3 }, { total: 100, flagged: 4 }, o)).toBe(false); // too few orders
    expect(rateJumped({ total: 50, flagged: 2 }, { total: 100, flagged: 0 }, o)).toBe(false); // < minFlagged
    expect(rateJumped({ total: 100, flagged: 4 }, { total: 100, flagged: 1 }, o)).toBe(false); // < 10% absolute
  });

  it("describes a jump with numbers and ordinary explanations, not blame", () => {
    const a = detectRateAnomaly({
      type: "CANCELLATIONS", label: "cancellation",
      recent: { total: 50, flagged: 10 }, baseline: { total: 100, flagged: 4 },
      minFlagged: 3, minAbsoluteRate: 0.1, recentDays: 14, baselineDays: 28,
    });
    expect(a).toHaveLength(1);
    expect(a[0]!.severity).toBe("review");
    expect(a[0]!.detail).toMatch(/10 of 50 orders/);
    expect(a[0]!.detail).toMatch(/stock-out/);
  });

  describe("staff cancellation patterns", () => {
    const team = (a: [number, number], b: [number, number]) => [
      { userId: "a", name: "Asha", ordersHandled: a[0], cancellations: a[1] },
      { userId: "b", name: "Ben", ordersHandled: b[0], cancellations: b[1] },
    ];

    it("flags a much higher rate, as a review item with caveats and sample sizes", () => {
      const out = detectStaffCancellationAnomalies(team([25, 6], [60, 1]));
      expect(out).toHaveLength(1);
      expect(out[0]!.title).toMatch(/differs from the rest of the team/);
      expect(out[0]!.detail).toMatch(/not a finding of wrongdoing/);
      expect(out[0]!.detail).toMatch(/6 of 25/);
      expect(out[0]!.severity).toBe("review");
      // The title/detail must never use accusatory language.
      expect(JSON.stringify(out)).not.toMatch(/theft|stole|fraud|steal|guilty/i);
    });

    it("does not flag small samples, normal rates, or a lone staff member", () => {
      expect(detectStaffCancellationAnomalies(team([10, 5], [60, 1]))).toEqual([]); // < 20 handled
      expect(detectStaffCancellationAnomalies(team([25, 2], [60, 1]))).toEqual([]); // < 3 cancels
      expect(detectStaffCancellationAnomalies(team([25, 3], [60, 5]))).toEqual([]); // 12% vs 8%
      expect(detectStaffCancellationAnomalies([{ userId: "a", name: "Asha", ordersHandled: 90, cancellations: 20 }])).toEqual([]);
    });
  });
});
