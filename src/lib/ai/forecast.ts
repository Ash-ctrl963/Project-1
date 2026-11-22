import { mean, stddev, clamp, addDaysToDate } from "@/lib/ai/stats";

/**
 * Baseline statistical forecasting. Deliberately simple and explainable:
 * no model is trained and nothing is hidden. Every forecast reports its
 * method, the history it used, and a plausible range, and refuses to
 * forecast when there isn't enough history rather than inventing a number.
 *
 * These are ESTIMATES for planning (staffing, prep). They never feed
 * pricing, payments or any transactional calculation.
 */

export interface DailyPoint {
  date: string; // local YYYY-MM-DD
  revenueCents: number;
  orderCount: number;
}

export type Forecast<T> =
  | { status: "ok"; method: string; basedOnDays: number; points: T[] }
  | { status: "insufficient_data"; reason: string };

export interface DailyForecastPoint {
  date: string;
  weekday: number; // 0 = Sunday
  expectedRevenueCents: number;
  lowRevenueCents: number;
  highRevenueCents: number;
  expectedOrders: number;
}

const MIN_HISTORY_DAYS = 14;
const MIN_ACTIVE_DAYS = 7;

/** Weekday (0 = Sunday) of a YYYY-MM-DD string, timezone-independent. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export { addDaysToDate };

/**
 * Next-N-days sales forecast: the average for each weekday over the history,
 * scaled by a damped recent trend (last 14 days vs the 14 before, clamped to
 * +-30% and square-rooted so one good week can't extrapolate wildly). The
 * band is +-1 standard deviation of that weekday's own history.
 *
 * `history` must be zero-filled, ascending, and EXCLUDE today (a partial day
 * would drag every average down).
 */
export function forecastDaily(history: DailyPoint[], horizonDays = 7): Forecast<DailyForecastPoint> {
  const activeDays = history.filter((d) => d.orderCount > 0).length;
  if (history.length < MIN_HISTORY_DAYS || activeDays < MIN_ACTIVE_DAYS) {
    return {
      status: "insufficient_data",
      reason: `Need at least ${MIN_HISTORY_DAYS} days of history with ${MIN_ACTIVE_DAYS}+ trading days; have ${history.length} days with ${activeDays} trading days.`,
    };
  }

  const last = history[history.length - 1] as DailyPoint;
  const recent = history.slice(-14);
  const prior = history.slice(-28, -14);
  const recentSum = recent.reduce((a, d) => a + d.revenueCents, 0);
  const priorSum = prior.reduce((a, d) => a + d.revenueCents, 0);
  const rawTrend = priorSum > 0 && prior.length === 14 ? recentSum / priorSum : 1;
  const trend = Math.sqrt(clamp(rawTrend, 0.7, 1.3));

  const points: DailyForecastPoint[] = [];
  for (let i = 1; i <= horizonDays; i++) {
    const date = addDaysToDate(last.date, i);
    const dow = weekdayOf(date);
    const same = history.filter((d) => weekdayOf(d.date) === dow);
    const rev = same.map((d) => d.revenueCents);
    const base = mean(rev);
    const sd = stddev(rev);
    const expected = base * trend;
    points.push({
      date,
      weekday: dow,
      expectedRevenueCents: Math.round(expected),
      lowRevenueCents: Math.max(0, Math.round(expected - sd)),
      highRevenueCents: Math.round(expected + sd),
      expectedOrders: Math.round(mean(same.map((d) => d.orderCount)) * trend * 10) / 10,
    });
  }
  return {
    status: "ok",
    method: "weekday average x damped 2-week trend (+-1 std dev band)",
    basedOnDays: history.length,
    points,
  };
}

export interface HourlyObservation {
  weekday: number;
  hour: number;
  orders: number; // total orders in that weekday-hour across the window
}

export interface HourlyForecastPoint {
  weekday: number;
  peakHours: { hour: number; expectedOrders: number }[];
}

/**
 * Typical busiest hours per weekday: total orders in each weekday-hour slot
 * divided by how many times that weekday occurred in the window.
 */
export function forecastHourly(
  observations: HourlyObservation[],
  windowDays: string[]
): Forecast<HourlyForecastPoint> {
  if (windowDays.length < MIN_HISTORY_DAYS || observations.reduce((a, o) => a + o.orders, 0) < 20) {
    return {
      status: "insufficient_data",
      reason: "Need at least 14 days of history and 20 orders to estimate hourly demand.",
    };
  }
  const occurrences = new Map<number, number>();
  for (const d of windowDays) {
    const w = weekdayOf(d);
    occurrences.set(w, (occurrences.get(w) ?? 0) + 1);
  }
  const points: HourlyForecastPoint[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    const n = occurrences.get(weekday) ?? 0;
    if (n === 0) continue;
    const slots = observations
      .filter((o) => o.weekday === weekday && o.orders > 0)
      .map((o) => ({ hour: o.hour, expectedOrders: Math.round((o.orders / n) * 10) / 10 }))
      .sort((a, b) => b.expectedOrders - a.expectedOrders || a.hour - b.hour)
      .slice(0, 3);
    points.push({ weekday, peakHours: slots });
  }
  return {
    status: "ok",
    method: "average orders per weekday-hour slot over the look-back window",
    basedOnDays: windowDays.length,
    points,
  };
}
