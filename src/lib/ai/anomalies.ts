import { mean, stddev } from "@/lib/ai/stats";
import { weekdayOf, type DailyPoint } from "@/lib/ai/forecast";

/**
 * Anomaly detection. An anomaly is a statistical oddity that deserves a
 * HUMAN look -- never a verdict. Staff-related findings in particular are
 * worded as "differs from the rest of the team", carry the sample sizes, and
 * always list innocent explanations. Detectors have minimum-sample rules so
 * a small restaurant with 3 orders doesn't generate noise.
 */

export interface Anomaly {
  id: string;
  type: "REVENUE_DAY" | "CANCELLATIONS" | "DISCOUNTS" | "REFUNDS" | "STAFF_CANCELLATIONS";
  severity: "info" | "review";
  title: string;
  detail: string;
  evidence: Record<string, number | string>;
  requiresHumanReview: true;
}

export function detectRevenueDayAnomalies(history: DailyPoint[], lookbackDays = 14): Anomaly[] {
  const out: Anomaly[] = [];
  const baselineEnd = history.length - lookbackDays;
  if (baselineEnd < 28) return out; // need ~4 weeks of baseline per weekday
  const baseline = history.slice(0, baselineEnd);
  for (const day of history.slice(baselineEnd)) {
    const same = baseline.filter((d) => weekdayOf(d.date) === weekdayOf(day.date));
    if (same.filter((d) => d.orderCount > 0).length < 4) continue;
    const revs = same.map((d) => d.revenueCents);
    const m = mean(revs);
    const sd = stddev(revs);
    if (sd === 0 || m === 0) continue;
    const z = (day.revenueCents - m) / sd;
    if (Math.abs(z) >= 2.5) {
      out.push({
        id: `revenue-day-${day.date}`,
        type: "REVENUE_DAY",
        severity: "info",
        title: `${day.date}: revenue ${z > 0 ? "well above" : "well below"} the usual for that weekday`,
        detail: `Revenue was ${(day.revenueCents / 100).toFixed(0)} against a typical ${(m / 100).toFixed(0)} for this weekday (${Math.abs(z).toFixed(1)} standard deviations ${z > 0 ? "above" : "below"}). Check for a holiday, closure, event, outage or data problem.`,
        evidence: {
          revenueCents: day.revenueCents,
          typicalCents: Math.round(m),
          zScore: Math.round(z * 10) / 10,
          comparedWeeks: same.length,
        },
        requiresHumanReview: true,
      });
    }
  }
  return out;
}

export interface RateWindow {
  total: number; // orders in window
  flagged: number; // e.g. cancelled
}

/** Fires when the recent rate is at least `factor`x the baseline AND big enough to matter. */
export function rateJumped(
  recent: RateWindow,
  baseline: RateWindow,
  opts: { factor: number; minFlagged: number; minAbsoluteRate: number }
): boolean {
  if (recent.total < 10 || baseline.total < 20) return false;
  if (recent.flagged < opts.minFlagged) return false;
  const r = recent.flagged / recent.total;
  const b = baseline.flagged / baseline.total;
  if (r < opts.minAbsoluteRate) return false;
  return b === 0 ? true : r >= b * opts.factor;
}

export function detectRateAnomaly(args: {
  type: Anomaly["type"];
  label: string; // "cancellation", "discount", "refund"
  recent: RateWindow;
  baseline: RateWindow;
  minFlagged: number;
  minAbsoluteRate: number;
  recentDays: number;
  baselineDays: number;
}): Anomaly[] {
  const { recent, baseline } = args;
  if (!rateJumped(recent, baseline, { factor: 2, minFlagged: args.minFlagged, minAbsoluteRate: args.minAbsoluteRate })) {
    return [];
  }
  const r = (recent.flagged / recent.total) * 100;
  const b = (baseline.flagged / baseline.total) * 100;
  return [
    {
      id: `${args.type.toLowerCase()}-rate`,
      type: args.type,
      severity: "review",
      title: `${args.label[0]?.toUpperCase()}${args.label.slice(1)} rate has risen`,
      detail: `${recent.flagged} of ${recent.total} orders in the last ${args.recentDays} days (${r.toFixed(1)}%) versus ${b.toFixed(1)}% over the previous ${args.baselineDays} days. Worth a look; common causes include a stock-out, a promotion, a kitchen delay or a menu change.`,
      evidence: {
        recentFlagged: recent.flagged,
        recentTotal: recent.total,
        recentRatePct: Math.round(r * 10) / 10,
        baselineRatePct: Math.round(b * 10) / 10,
      },
      requiresHumanReview: true,
    },
  ];
}

export interface ActorStat {
  userId: string;
  name: string;
  ordersHandled: number;
  cancellations: number;
}

/**
 * Compares each staff member's cancellation rate with the rest of the team.
 * Needs real volume on both sides; with a single staff member there is
 * nothing to compare against, so nothing is flagged.
 */
export function detectStaffCancellationAnomalies(actors: ActorStat[]): Anomaly[] {
  const out: Anomaly[] = [];
  for (const a of actors) {
    const others = actors.filter((o) => o.userId !== a.userId);
    const othersHandled = others.reduce((s, o) => s + o.ordersHandled, 0);
    const othersCancels = others.reduce((s, o) => s + o.cancellations, 0);
    if (a.ordersHandled < 20 || othersHandled < 40 || a.cancellations < 3) continue;
    const rate = a.cancellations / a.ordersHandled;
    const othersRate = othersCancels / othersHandled;
    const significantlyHigher = othersRate === 0 ? rate >= 0.1 : rate >= othersRate * 3 && rate - othersRate >= 0.05;
    if (!significantlyHigher) continue;
    out.push({
      id: `staff-cancel-${a.userId}`,
      type: "STAFF_CANCELLATIONS",
      severity: "review",
      title: `${a.name}'s cancellation rate differs from the rest of the team`,
      detail: `${a.cancellations} of ${a.ordersHandled} orders ${a.name} handled were cancelled (${(rate * 100).toFixed(1)}%) versus ${(othersRate * 100).toFixed(1)}% for the rest of the team. This is a statistical difference, not a finding of wrongdoing: it can have ordinary causes (covering the till, handling difficult tables, training, shift timing). Please review the orders before drawing any conclusion.`,
      evidence: {
        ordersHandled: a.ordersHandled,
        cancellations: a.cancellations,
        ratePct: Math.round(rate * 1000) / 10,
        restOfTeamRatePct: Math.round(othersRate * 1000) / 10,
      },
      requiresHumanReview: true,
    });
  }
  return out;
}
