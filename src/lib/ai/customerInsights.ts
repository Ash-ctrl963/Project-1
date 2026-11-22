import { sql } from "drizzle-orm";
import { withRlsContext } from "@/db/client";
import { mean, round } from "@/lib/ai/stats";

/**
 * Customer intelligence: segmentation, churn risk and lifetime value from
 * order history. Heuristics, not ML -- with cafe-scale data a transparent
 * rule ("hasn't visited in 2x their usual gap") is more trustworthy than a
 * model trained on a few hundred rows, and an owner can act on it.
 */

export type Segment = "NEW" | "ONE_TIME" | "REGULAR" | "LOYAL" | "AT_RISK" | "LOST";

export interface CustomerHistory {
  customerId: string;
  name: string | null;
  orderTimes: Date[]; // sales only, any order
  totalSpentCents: number;
}

export interface CustomerProfile {
  customerId: string;
  name: string | null;
  segment: Segment;
  orderCount: number;
  totalSpentCents: number;
  avgOrderCents: number;
  daysSinceLastOrder: number;
  typicalGapDays: number | null;
  /** 0..1, null when there's no repeat pattern to compare against. */
  churnRisk: number | null;
  /** Total spent so far (historical lifetime value). */
  lifetimeValueCents: number;
  /** Expected spend over the next 90 days; null without a repeat pattern. */
  predictedNext90DaysCents: number | null;
}

const DAY = 86400000;

export function profileCustomer(h: CustomerHistory, now: Date): CustomerProfile {
  const times = [...h.orderTimes].sort((a, b) => a.getTime() - b.getTime());
  const n = times.length;
  const last = times[n - 1]!;
  const daysSince = Math.max(0, (now.getTime() - last.getTime()) / DAY);
  const avgOrder = n > 0 ? h.totalSpentCents / n : 0;

  let gap: number | null = null;
  if (n >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < n; i++) gaps.push((times[i]!.getTime() - times[i - 1]!.getTime()) / DAY);
    // Floor at 1 day so two same-day orders don't read as a "daily" habit.
    gap = Math.max(1, mean(gaps));
  }

  let segment: Segment;
  let churn: number | null = null;
  if (n === 1) {
    segment = daysSince <= 30 ? "NEW" : "ONE_TIME";
  } else {
    const g = gap!;
    churn = Math.min(1, daysSince / (3 * g));
    if (daysSince > 4 * g || daysSince > 120) segment = "LOST";
    else if (daysSince > 2 * g) segment = "AT_RISK";
    else segment = n >= 5 ? "LOYAL" : "REGULAR";
  }

  return {
    customerId: h.customerId,
    name: h.name,
    segment,
    orderCount: n,
    totalSpentCents: h.totalSpentCents,
    avgOrderCents: Math.round(avgOrder),
    daysSinceLastOrder: round(daysSince, 1),
    typicalGapDays: gap === null ? null : round(gap, 1),
    churnRisk: churn === null ? null : round(churn, 2),
    lifetimeValueCents: h.totalSpentCents,
    predictedNext90DaysCents:
      gap === null || churn === null ? null : Math.round(avgOrder * (90 / gap) * (1 - churn)),
  };
}

export interface CustomerIntelligence {
  totalCustomers: number;
  segments: Record<Segment, number>;
  avgLifetimeValueCents: number;
  repeatRate: number | null;
  atRisk: CustomerProfile[]; // highest-value first
  disclaimer: string;
}

export function summariseProfiles(profiles: CustomerProfile[]): CustomerIntelligence {
  const segments: Record<Segment, number> = {
    NEW: 0, ONE_TIME: 0, REGULAR: 0, LOYAL: 0, AT_RISK: 0, LOST: 0,
  };
  for (const p of profiles) segments[p.segment]++;
  const repeaters = profiles.filter((p) => p.orderCount >= 2).length;
  return {
    totalCustomers: profiles.length,
    segments,
    avgLifetimeValueCents: Math.round(mean(profiles.map((p) => p.lifetimeValueCents))),
    repeatRate: profiles.length ? repeaters / profiles.length : null,
    atRisk: profiles
      .filter((p) => p.segment === "AT_RISK")
      .sort((a, b) => b.totalSpentCents - a.totalSpentCents)
      .slice(0, 10),
    disclaimer:
      "Segments and churn risk are simple rules based on each customer's own visit pattern, not predictions from a trained model. Phone-identified customers only.",
  };
}

export async function getCustomerProfiles(
  restaurantId: string,
  now = new Date()
): Promise<CustomerProfile[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const res = await tx.execute(
      sql`SELECT c.id AS id, c.name AS name,
                 json_agg(o.placed_at ORDER BY o.placed_at) AS times,
                 sum(o.total_cents)::float8 AS spent
          FROM customers c
          JOIN orders o ON o.customer_id = c.id AND o.restaurant_id = c.restaurant_id
          WHERE c.restaurant_id = ${restaurantId}
            AND o.status NOT IN ('CANCELLED','REFUNDED')
          GROUP BY c.id, c.name`
    );
    return (res.rows as Record<string, unknown>[]).map((r) =>
      profileCustomer(
        {
          customerId: String(r.id),
          name: (r.name as string | null) ?? null,
          // json_agg, not array_agg: the driver layer returns timestamptz[] as a
          // raw "{...}" string in some versions, but json always parses to a real array.
          orderTimes: (r.times as (Date | string)[]).map((t) => new Date(t)),
          totalSpentCents: Number(r.spent),
        },
        now
      )
    );
  });
}

export async function getCustomerIntelligence(
  restaurantId: string,
  now = new Date()
): Promise<CustomerIntelligence> {
  return summariseProfiles(await getCustomerProfiles(restaurantId, now));
}

export interface Recommendation {
  menuItemId: string;
  name: string;
  reason: string;
}

/**
 * "What to suggest next time": the customer's own most-ordered items that
 * are still on the menu, then items often bought alongside them that they
 * haven't tried. Deterministic and explainable.
 */
export async function getCustomerRecommendations(
  restaurantId: string,
  customerId: string
): Promise<Recommendation[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const sale = sql`o.status NOT IN ('CANCELLED','REFUNDED')`;
    const own = await tx.execute(
      sql`SELECT oi.menu_item_id AS id, max(mi.name) AS name, sum(oi.quantity)::int AS qty
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          JOIN menu_items mi ON mi.id = oi.menu_item_id
            AND mi.restaurant_id = ${restaurantId} AND mi.is_active AND mi.is_available
          WHERE o.restaurant_id = ${restaurantId} AND o.customer_id = ${customerId} AND ${sale}
          GROUP BY oi.menu_item_id ORDER BY qty DESC, name ASC LIMIT 3`
    );
    const recs: Recommendation[] = (own.rows as Record<string, unknown>[]).map((r) => ({
      menuItemId: String(r.id),
      name: String(r.name),
      reason: `Ordered ${r.qty} time(s) before`,
    }));
    const ownIds = recs.map((r) => r.menuItemId);

    if (ownIds.length > 0) {
      const co = await tx.execute(
        sql`SELECT b.menu_item_id AS id, max(mi.name) AS name, count(DISTINCT b.order_id)::int AS n
            FROM order_items a
            JOIN order_items b ON b.order_id = a.order_id AND b.menu_item_id <> a.menu_item_id
            JOIN orders o ON o.id = a.order_id
            JOIN menu_items mi ON mi.id = b.menu_item_id
              AND mi.restaurant_id = ${restaurantId} AND mi.is_active AND mi.is_available
            WHERE o.restaurant_id = ${restaurantId} AND ${sale}
              AND a.menu_item_id IN (${sql.join(ownIds.map((i) => sql`${i}`), sql`, `)})
              AND b.menu_item_id NOT IN (${sql.join(ownIds.map((i) => sql`${i}`), sql`, `)})
              AND NOT EXISTS (
                SELECT 1 FROM order_items x JOIN orders ox ON ox.id = x.order_id
                WHERE ox.customer_id = ${customerId} AND x.menu_item_id = b.menu_item_id)
            GROUP BY b.menu_item_id HAVING count(DISTINCT b.order_id) >= 2
            ORDER BY n DESC, name ASC LIMIT 2`
      );
      for (const r of co.rows as Record<string, unknown>[]) {
        recs.push({
          menuItemId: String(r.id),
          name: String(r.name),
          reason: `Often bought with their usual order (${r.n} orders)`,
        });
      }
    }
    return recs;
  });
}
