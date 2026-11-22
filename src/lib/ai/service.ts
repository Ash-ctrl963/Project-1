import { sql } from "drizzle-orm";
import { withRlsContext, type Tx } from "@/db/client";
import { resolveLastNDays, startOfLocalDay } from "@/lib/analytics/range";
import {
  forecastDaily,
  forecastHourly,
  weekdayOf,
  type DailyPoint,
  type HourlyObservation,
  type Forecast,
  type DailyForecastPoint,
  type HourlyForecastPoint,
} from "@/lib/ai/forecast";
import {
  detectRevenueDayAnomalies,
  detectRateAnomaly,
  detectStaffCancellationAnomalies,
  type Anomaly,
  type ActorStat,
} from "@/lib/ai/anomalies";

/** Fully-completed local days only: today is partial and would skew every average. */
const HISTORY_DAYS = 56;
const SALE = sql`o.status NOT IN ('CANCELLED','REFUNDED')`;

async function rows(tx: Tx, q: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  return (await tx.execute(q)).rows as Record<string, unknown>[];
}
const num = (v: unknown) => Number(v ?? 0);

function historyWindow(timezone: string, now: Date) {
  const r = resolveLastNDays(HISTORY_DAYS + 1, timezone, now);
  const days = r.days.slice(0, -1); // drop today
  const today = r.days[r.days.length - 1] as string;
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return { days, start: r.start, end: startOfLocalDay({ y, m, d }, timezone), today };
}

async function dailyHistory(
  tx: Tx,
  restaurantId: string,
  timezone: string,
  w: ReturnType<typeof historyWindow>
): Promise<DailyPoint[]> {
  const res = await rows(
    tx,
    sql`SELECT to_char(o.placed_at AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day,
               count(*)::int AS orders, sum(o.total_cents)::float8 AS revenue
        FROM orders o
        WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${w.start}
          AND o.placed_at < ${w.end} AND ${SALE}
        GROUP BY 1`
  );
  const map = new Map(res.map((r) => [String(r.day), r]));
  return w.days.map((date) => ({
    date,
    revenueCents: num(map.get(date)?.revenue),
    orderCount: num(map.get(date)?.orders),
  }));
}

/**
 * Drops the quiet stretch before the first ever order. A restaurant that
 * started trading 6 weeks ago has no "zero revenue" days before that -- it
 * simply wasn't open on the platform -- and counting them would drag every
 * weekday average down. Zero days AFTER trading began are kept: they are
 * real closed or empty days.
 */
export function trimLeadingEmptyDays(history: DailyPoint[]): DailyPoint[] {
  const firstActive = history.findIndex((d) => d.orderCount > 0);
  return firstActive <= 0 ? history : history.slice(firstActive);
}

export interface SalesForecast {
  generatedFor: { timezone: string; basedOnThrough: string };
  daily: Forecast<DailyForecastPoint>;
  hourly: Forecast<HourlyForecastPoint>;
  itemDemand: {
    status: "ok" | "insufficient_data";
    method: string;
    items: { menuItemId: string; name: string; expectedUnitsNext7Days: number }[];
    reason?: string;
  };
  disclaimer: string;
}

export async function getSalesForecast(
  restaurantId: string,
  timezone: string,
  now = new Date()
): Promise<SalesForecast> {
  const w = historyWindow(timezone, now);
  return withRlsContext({ restaurantId }, async (tx) => {
    const history = trimLeadingEmptyDays(await dailyHistory(tx, restaurantId, timezone, w));
    const windowDays = history.map((d) => d.date);

    const hourRows = await rows(
      tx,
      sql`SELECT extract(dow FROM o.placed_at AT TIME ZONE ${timezone})::int AS dow,
                 extract(hour FROM o.placed_at AT TIME ZONE ${timezone})::int AS hour,
                 count(*)::int AS n
          FROM orders o
          WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${w.start}
            AND o.placed_at < ${w.end} AND ${SALE}
          GROUP BY 1, 2`
    );
    const obs: HourlyObservation[] = hourRows.map((r) => ({
      weekday: num(r.dow),
      hour: num(r.hour),
      orders: num(r.n),
    }));

    // Item demand: last 28 completed days of units sold, scaled to 7 days.
    const itemStart = resolveLastNDays(29, timezone, now).start;
    const items = await rows(
      tx,
      sql`SELECT oi.menu_item_id AS id, max(oi.name_snapshot) AS name, sum(oi.quantity)::int AS qty
          FROM order_items oi JOIN orders o ON o.id = oi.order_id
          WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${itemStart}
            AND o.placed_at < ${w.end} AND ${SALE}
          GROUP BY oi.menu_item_id ORDER BY qty DESC, name ASC LIMIT 10`
    );
    const totalUnits = items.reduce((a, r) => a + num(r.qty), 0);
    const itemDemand: SalesForecast["itemDemand"] =
      history.filter((d) => d.orderCount > 0).length >= 7 && totalUnits >= 10
        ? {
            status: "ok",
            method: "units sold over the last 28 days, scaled to 7 days",
            items: items.map((r) => ({
              menuItemId: String(r.id),
              name: String(r.name),
              expectedUnitsNext7Days: Math.round((num(r.qty) / 28) * 7),
            })),
          }
        : {
            status: "insufficient_data",
            method: "units sold over the last 28 days, scaled to 7 days",
            items: [],
            reason: "Need at least 7 trading days and 10 items sold to estimate item demand.",
          };

    return {
      generatedFor: { timezone, basedOnThrough: w.days[w.days.length - 1] as string },
      daily: forecastDaily(history, 7),
      hourly: forecastHourly(obs, windowDays),
      itemDemand,
      disclaimer:
        "Statistical estimates from your own past orders, for planning only. They are not guarantees and never affect prices, payments or orders.",
    };
  });
}

export interface AnomalyReport {
  anomalies: Anomaly[];
  checked: string[];
  note: string;
}

export async function getAnomalies(
  restaurantId: string,
  timezone: string,
  now = new Date()
): Promise<AnomalyReport> {
  const w = historyWindow(timezone, now);
  const recent = resolveLastNDays(15, timezone, now); // 14 full days + today
  const recentStart = recent.start;
  const baselineStart = resolveLastNDays(43, timezone, now).start; // 28 days before that

  return withRlsContext({ restaurantId }, async (tx) => {
    const history = trimLeadingEmptyDays(await dailyHistory(tx, restaurantId, timezone, w));

    const count = async (from: Date, to: Date, extra: ReturnType<typeof sql>) => {
      const [r] = await rows(
        tx,
        sql`SELECT count(*)::int AS n FROM orders o
            WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${from}
              AND o.placed_at < ${to} AND ${extra}`
      );
      return num(r?.n);
    };
    const T = sql`true`;
    const window = async (flag: ReturnType<typeof sql>, base: ReturnType<typeof sql>) => ({
      recent: {
        total: await count(recentStart, w.end, base),
        flagged: await count(recentStart, w.end, sql`${base} AND ${flag}`),
      },
      baseline: {
        total: await count(baselineStart, recentStart, base),
        flagged: await count(baselineStart, recentStart, sql`${base} AND ${flag}`),
      },
    });

    const cancel = await window(sql`o.status = 'CANCELLED'`, T);
    const discount = await window(sql`o.discount_cents > 0`, SALE);
    const refund = await window(sql`o.status = 'REFUNDED'`, T);

    const actorRows = await rows(
      tx,
      sql`SELECT e.actor_user_id AS id, u.full_name AS name,
                 count(DISTINCT e.order_id)::int AS handled,
                 count(DISTINCT e.order_id) FILTER (WHERE e.to_status = 'CANCELLED')::int AS cancels
          FROM order_status_events e
          JOIN users u ON u.id = e.actor_user_id
          WHERE e.restaurant_id = ${restaurantId} AND e.actor_user_id IS NOT NULL
            AND e.created_at >= ${baselineStart} AND e.created_at < ${w.end}
          GROUP BY e.actor_user_id, u.full_name`
    );
    const actors: ActorStat[] = actorRows.map((r) => ({
      userId: String(r.id),
      name: String(r.name),
      ordersHandled: num(r.handled),
      cancellations: num(r.cancels),
    }));

    const anomalies: Anomaly[] = [
      ...detectRevenueDayAnomalies(history, 14),
      ...detectRateAnomaly({
        type: "CANCELLATIONS", label: "cancellation", ...cancel,
        minFlagged: 3, minAbsoluteRate: 0.1, recentDays: 14, baselineDays: 28,
      }),
      ...detectRateAnomaly({
        type: "DISCOUNTS", label: "discount", ...discount,
        minFlagged: 5, minAbsoluteRate: 0.2, recentDays: 14, baselineDays: 28,
      }),
      ...detectRateAnomaly({
        type: "REFUNDS", label: "refund", ...refund,
        minFlagged: 2, minAbsoluteRate: 0.03, recentDays: 14, baselineDays: 28,
      }),
      ...detectStaffCancellationAnomalies(actors),
    ];

    return {
      anomalies,
      checked: [
        "Daily revenue vs the same weekday's history",
        "Cancellation rate (last 14 days vs previous 28)",
        "Discount rate (last 14 days vs previous 28)",
        "Refund rate (last 14 days vs previous 28)",
        "Staff cancellation rate vs the rest of the team (last 42 days)",
      ],
      note:
        "These are statistical oddities that need a human look. None of them is a finding of error or wrongdoing.",
    };
  });
}

export { weekdayOf };
