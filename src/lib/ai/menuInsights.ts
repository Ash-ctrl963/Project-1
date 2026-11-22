import { sql } from "drizzle-orm";
import { withRlsContext } from "@/db/client";
import { addDaysToDate, median, percentile } from "@/lib/ai/stats";
import { resolveRange } from "@/lib/analytics/range";

/**
 * Menu analytics. Rules are explicit and returned with each finding so an
 * owner can see *why* something was flagged -- the model never invents them.
 *
 * Margin: this app records selling prices only, not ingredient/item costs.
 * Margin analysis is therefore reported as UNAVAILABLE instead of being
 * estimated; it becomes possible when a cost field (or inventory) exists.
 */

export interface ItemPeriod {
  menuItemId: string;
  name: string;
  qty: number;
  revenueCents: number;
}

export interface DecliningItem {
  menuItemId: string;
  name: string;
  previousQty: number;
  currentQty: number;
  changePct: number;
}

/** Pure: items whose volume fell sharply between two equal windows. */
export function findDeclining(
  current: ItemPeriod[],
  previous: ItemPeriod[],
  opts = { minPreviousQty: 5, dropPct: 30 }
): DecliningItem[] {
  const cur = new Map(current.map((i) => [i.menuItemId, i.qty]));
  const out: DecliningItem[] = [];
  for (const p of previous) {
    if (p.qty < opts.minPreviousQty) continue; // too little to call a trend
    const c = cur.get(p.menuItemId) ?? 0;
    const changePct = ((c - p.qty) / p.qty) * 100;
    if (changePct <= -opts.dropPct) {
      out.push({
        menuItemId: p.menuItemId,
        name: p.name,
        previousQty: p.qty,
        currentQty: c,
        changePct: Math.round(changePct),
      });
    }
  }
  return out.sort((a, b) => a.changePct - b.changePct);
}

export interface PromotionCandidate {
  menuItemId: string;
  name: string;
  soldLast28Days: number;
  reason: string;
}

/**
 * Pure: available items selling in the bottom quartile of the active menu,
 * excluding anything added in the last 14 days (too new to judge). The
 * reason string states the rule so the suggestion is auditable.
 */
export function findPromotionCandidates(
  items: { menuItemId: string; name: string; qty: number; createdAt: Date; isAvailable: boolean }[],
  now = new Date()
): PromotionCandidate[] {
  const eligible = items.filter(
    (i) => i.isAvailable && now.getTime() - i.createdAt.getTime() > 14 * 86400000
  );
  if (eligible.length < 4) return []; // not enough menu to rank meaningfully
  const cutoff = percentile(
    eligible.map((i) => i.qty),
    0.25
  );
  return eligible
    .filter((i) => i.qty <= cutoff)
    .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name))
    .map((i) => ({
      menuItemId: i.menuItemId,
      name: i.name,
      soldLast28Days: i.qty,
      reason: `Sold ${i.qty} in the last 28 days, in the bottom quarter of your available menu (median ${median(
        eligible.map((e) => e.qty)
      )}). Worth a promotion or a menu-position change.`,
    }));
}

export interface Combo {
  itemA: { menuItemId: string; name: string };
  itemB: { menuItemId: string; name: string };
  orders: number;
}

export interface MenuInsights {
  window: { days: number; start: Date; end: Date };
  best: ItemPeriod[];
  worst: ItemPeriod[];
  declining: DecliningItem[];
  combos: Combo[];
  promotionCandidates: PromotionCandidate[];
  margin: { available: false; reason: string };
}

const DAYS = 28;

export async function getMenuInsights(
  restaurantId: string,
  timezone: string,
  now = new Date()
): Promise<MenuInsights> {
  const today = resolveRange("today", timezone, { now }).days[0]!;
  const lastDate = addDaysToDate(today, -1);
  const cur = resolveRange("custom", timezone, {
    from: addDaysToDate(lastDate, -(DAYS - 1)),
    to: lastDate,
  });
  const prev = resolveRange("custom", timezone, {
    from: addDaysToDate(lastDate, -(2 * DAYS - 1)),
    to: addDaysToDate(lastDate, -DAYS),
  });

  return withRlsContext({ restaurantId }, async (tx) => {
    const sale = sql`o.status NOT IN ('CANCELLED','REFUNDED')`;
    const period = async (r: { start: Date; end: Date }): Promise<ItemPeriod[]> => {
      const res = await tx.execute(
        sql`SELECT oi.menu_item_id AS id, max(oi.name_snapshot) AS name,
                   sum(oi.quantity)::int AS qty, sum(oi.line_subtotal_cents)::float8 AS revenue
            FROM order_items oi JOIN orders o ON o.id = oi.order_id
            WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${r.start}
              AND o.placed_at < ${r.end} AND ${sale}
            GROUP BY oi.menu_item_id`
      );
      return (res.rows as Record<string, unknown>[]).map((x) => ({
        menuItemId: String(x.id),
        name: String(x.name),
        qty: Number(x.qty),
        revenueCents: Number(x.revenue),
      }));
    };
    const current = await period(cur);
    const previous = await period(prev);

    const menuRes = await tx.execute(
      sql`SELECT id, name, is_available, created_at FROM menu_items
          WHERE restaurant_id = ${restaurantId} AND is_active = true`
    );
    const soldMap = new Map(current.map((i) => [i.menuItemId, i.qty]));
    const menuRows = (menuRes.rows as Record<string, unknown>[]).map((m) => ({
      menuItemId: String(m.id),
      name: String(m.name),
      qty: soldMap.get(String(m.id)) ?? 0,
      createdAt: new Date(String(m.created_at)),
      isAvailable: Boolean(m.is_available),
    }));

    // Pairs of different items bought in the same order, at least 3 times.
    const comboRes = await tx.execute(
      sql`SELECT a.menu_item_id AS a_id, max(a.name_snapshot) AS a_name,
                 b.menu_item_id AS b_id, max(b.name_snapshot) AS b_name,
                 count(DISTINCT a.order_id)::int AS n
          FROM order_items a
          JOIN order_items b ON b.order_id = a.order_id AND a.menu_item_id < b.menu_item_id
          JOIN orders o ON o.id = a.order_id
          WHERE o.restaurant_id = ${restaurantId} AND o.placed_at >= ${cur.start}
            AND o.placed_at < ${cur.end} AND ${sale}
          GROUP BY a.menu_item_id, b.menu_item_id
          HAVING count(DISTINCT a.order_id) >= 3
          ORDER BY n DESC, a_name ASC LIMIT 10`
    );

    const sortedBest = [...current].sort((a, b) => b.qty - a.qty || b.revenueCents - a.revenueCents);
    return {
      window: { days: DAYS, start: cur.start, end: cur.end },
      best: sortedBest.slice(0, 5),
      worst: [...menuRows]
        .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name))
        .slice(0, 5)
        .map((m) => ({ menuItemId: m.menuItemId, name: m.name, qty: m.qty, revenueCents: 0 })),
      declining: findDeclining(current, previous),
      combos: (comboRes.rows as Record<string, unknown>[]).map((c) => ({
        itemA: { menuItemId: String(c.a_id), name: String(c.a_name) },
        itemB: { menuItemId: String(c.b_id), name: String(c.b_name) },
        orders: Number(c.n),
      })),
      promotionCandidates: findPromotionCandidates(menuRows, now),
      margin: {
        available: false,
        reason:
          "No item cost data is recorded, so margins can't be calculated. Nothing is estimated.",
      },
    };
  });
}
