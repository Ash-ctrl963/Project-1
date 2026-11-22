import { sql, eq, asc } from "drizzle-orm";
import { branches } from "@/db/schema";
import { withRlsContext, type Tx } from "@/db/client";
import type { ResolvedRange } from "@/lib/analytics/range";

/**
 * Every number here comes from a real query over orders -- nothing is
 * stored or estimated.
 *
 * What counts as a sale: any order that wasn't CANCELLED or REFUNDED.
 * That deliberately includes unpaid pay-at-table orders (the food was
 * served) and in-flight ones, so the figures match what the floor sees.
 * Revenue is the order total (after discount, including tax), in cents.
 */
const SALE = sql`o.status NOT IN ('CANCELLED','REFUNDED')`;

export interface AnalyticsReport {
  range: { preset: string; start: Date; end: Date; timezone: string };
  summary: {
    revenueCents: number;
    orderCount: number;
    avgOrderValueCents: number;
    discountCents: number;
    taxCents: number;
    cancelledOrRefundedCount: number;
  };
  daily: { date: string; revenueCents: number; orderCount: number }[];
  topItems: { menuItemId: string; name: string; quantity: number; revenueCents: number }[];
  worstItems: { menuItemId: string; name: string; quantity: number; revenueCents: number }[];
  categoryRevenue: { category: string; quantity: number; revenueCents: number }[];
  coupons: { code: string; uses: number; discountCents: number; revenueCents: number }[];
  peakHours: { hour: number; orderCount: number; revenueCents: number }[];
  tables: { tableId: string; name: string; orderCount: number; revenueCents: number }[];
  customers: {
    uniqueCustomers: number;
    repeatCustomers: number;
    repeatRate: number | null; // null when no identified customers in range
    anonymousOrders: number;
  };
}

async function rows<T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await tx.execute(query);
  return result.rows as T[];
}

const num = (v: unknown): number => Number(v ?? 0);

export async function getAnalytics(
  restaurantId: string,
  range: ResolvedRange
): Promise<AnalyticsReport> {
  const { start, end, timezone: tz } = range;

  return withRlsContext({ restaurantId }, async (tx) => {
    // Explicit restaurant_id filters everywhere: RLS is the backstop, not the plan.
    const inRange = sql`o.restaurant_id = ${restaurantId} AND o.placed_at >= ${start} AND o.placed_at < ${end}`;

    const [s] = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT
            count(*) FILTER (WHERE ${SALE})::int AS order_count,
            coalesce(sum(o.total_cents) FILTER (WHERE ${SALE}), 0)::float8 AS revenue,
            coalesce(sum(o.discount_cents) FILTER (WHERE ${SALE}), 0)::float8 AS discount,
            coalesce(sum(o.tax_cents) FILTER (WHERE ${SALE}), 0)::float8 AS tax,
            count(*) FILTER (WHERE NOT (${SALE}))::int AS lost
          FROM orders o WHERE ${inRange}`
    );
    const orderCount = num(s?.order_count);
    const revenueCents = num(s?.revenue);

    const dailyRows = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT to_char(o.placed_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day,
                 count(*)::int AS orders,
                 coalesce(sum(o.total_cents), 0)::float8 AS revenue
          FROM orders o WHERE ${inRange} AND ${SALE} GROUP BY 1`
    );
    const dailyMap = new Map(dailyRows.map((r) => [String(r.day), r]));

    const itemBase = (order: "DESC" | "ASC") =>
      order === "DESC"
        ? sql`SELECT oi.menu_item_id AS id, max(oi.name_snapshot) AS name,
                     sum(oi.quantity)::int AS qty,
                     sum(oi.line_subtotal_cents)::float8 AS revenue
              FROM order_items oi JOIN orders o ON o.id = oi.order_id
              WHERE ${inRange} AND ${SALE}
              GROUP BY oi.menu_item_id
              ORDER BY qty DESC, revenue DESC LIMIT 10`
        : // Worst sellers come from the CURRENT menu so items with zero sales
          // appear (they're the whole point); the date filter lives in the
          // join so unsold items aren't filtered out.
          sql`SELECT mi.id AS id, mi.name AS name,
                     coalesce(sum(oi.quantity), 0)::int AS qty,
                     coalesce(sum(oi.line_subtotal_cents), 0)::float8 AS revenue
              FROM menu_items mi
              LEFT JOIN order_items oi ON oi.menu_item_id = mi.id
              LEFT JOIN orders o ON o.id = oi.order_id
                AND o.placed_at >= ${start} AND o.placed_at < ${end}
                AND o.status NOT IN ('CANCELLED','REFUNDED')
              WHERE mi.restaurant_id = ${restaurantId} AND mi.is_active = true
              GROUP BY mi.id, mi.name
              ORDER BY qty ASC, mi.name ASC LIMIT 10`;

    const mapItems = (r: Record<string, unknown>) => ({
      menuItemId: String(r.id),
      name: String(r.name),
      quantity: num(r.qty),
      revenueCents: num(r.revenue),
    });
    const topItems = (await rows<Record<string, unknown>>(tx, itemBase("DESC"))).map(mapItems);
    const worstItems = (await rows<Record<string, unknown>>(tx, itemBase("ASC"))).map(mapItems);

    const categoryRows = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT coalesce(mc.name, 'Uncategorised') AS category,
                 sum(oi.quantity)::int AS qty,
                 sum(oi.line_subtotal_cents)::float8 AS revenue
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          LEFT JOIN menu_categories mc ON mc.id = oi.category_id
          WHERE ${inRange} AND ${SALE}
          GROUP BY 1 ORDER BY revenue DESC`
    );

    const couponRows = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT o.coupon_code AS code, count(*)::int AS uses,
                 sum(o.discount_cents)::float8 AS discount,
                 sum(o.total_cents)::float8 AS revenue
          FROM orders o
          WHERE ${inRange} AND ${SALE} AND o.coupon_code IS NOT NULL
          GROUP BY o.coupon_code ORDER BY uses DESC, code ASC`
    );

    const hourRows = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT extract(hour FROM o.placed_at AT TIME ZONE ${tz})::int AS hour,
                 count(*)::int AS orders,
                 sum(o.total_cents)::float8 AS revenue
          FROM orders o WHERE ${inRange} AND ${SALE} GROUP BY 1`
    );
    const hourMap = new Map(hourRows.map((r) => [num(r.hour), r]));

    const tableRows = await rows<Record<string, unknown>>(
      tx,
      sql`SELECT t.id AS id, t.name AS name,
                 count(o.id)::int AS orders,
                 coalesce(sum(o.total_cents), 0)::float8 AS revenue
          FROM tables t
          LEFT JOIN orders o ON o.table_id = t.id
            AND o.placed_at >= ${start} AND o.placed_at < ${end}
            AND o.status NOT IN ('CANCELLED','REFUNDED')
          WHERE t.restaurant_id = ${restaurantId} AND t.is_active = true
          GROUP BY t.id, t.name ORDER BY revenue DESC, t.name ASC`
    );

    // Repeat rate: of the identified customers who ordered in this range, how
    // many have placed 2+ sales up to the end of the range (all-time history,
    // so a regular's first order in this window still counts them as repeat).
    const [c] = await rows<Record<string, unknown>>(
      tx,
      sql`WITH in_range AS (
            SELECT DISTINCT o.customer_id FROM orders o
            WHERE ${inRange} AND ${SALE} AND o.customer_id IS NOT NULL
          )
          SELECT
            (SELECT count(*) FROM in_range)::int AS uniq,
            (SELECT count(*) FROM in_range ir WHERE (
               SELECT count(*) FROM orders o2
               WHERE o2.restaurant_id = ${restaurantId}
                 AND o2.customer_id = ir.customer_id
                 AND o2.placed_at < ${end}
                 AND o2.status NOT IN ('CANCELLED','REFUNDED')) >= 2)::int AS repeat,
            (SELECT count(*) FROM orders o WHERE ${inRange} AND ${SALE}
               AND o.customer_id IS NULL)::int AS anon`
    );
    const uniq = num(c?.uniq);
    const repeat = num(c?.repeat);

    return {
      range: { preset: range.preset, start, end, timezone: tz },
      summary: {
        revenueCents,
        orderCount,
        avgOrderValueCents: orderCount > 0 ? Math.round(revenueCents / orderCount) : 0,
        discountCents: num(s?.discount),
        taxCents: num(s?.tax),
        cancelledOrRefundedCount: num(s?.lost),
      },
      daily: range.days.map((date) => {
        const r = dailyMap.get(date);
        return { date, revenueCents: num(r?.revenue), orderCount: num(r?.orders) };
      }),
      topItems,
      worstItems,
      categoryRevenue: categoryRows.map((r) => ({
        category: String(r.category),
        quantity: num(r.qty),
        revenueCents: num(r.revenue),
      })),
      coupons: couponRows.map((r) => ({
        code: String(r.code),
        uses: num(r.uses),
        discountCents: num(r.discount),
        revenueCents: num(r.revenue),
      })),
      peakHours: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        orderCount: num(hourMap.get(hour)?.orders),
        revenueCents: num(hourMap.get(hour)?.revenue),
      })),
      tables: tableRows.map((r) => ({
        tableId: String(r.id),
        name: String(r.name),
        orderCount: num(r.orders),
        revenueCents: num(r.revenue),
      })),
      customers: {
        uniqueCustomers: uniq,
        repeatCustomers: repeat,
        repeatRate: uniq > 0 ? repeat / uniq : null,
        anonymousOrders: num(c?.anon),
      },
    };
  });
}

/**
 * Timezone is stored per branch. Analytics report one restaurant-wide day
 * boundary, so use the oldest branch's zone (the first one created, which
 * registration seeds). Mixed-timezone chains would need per-branch reports.
 */
export async function getRestaurantTimezone(restaurantId: string): Promise<string> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [b] = await tx
      .select({ tz: branches.timezone })
      .from(branches)
      .where(eq(branches.restaurantId, restaurantId))
      .orderBy(asc(branches.createdAt))
      .limit(1);
    return b?.tz ?? "Asia/Kolkata";
  });
}
