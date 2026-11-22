import { z } from "zod";
import { sql } from "drizzle-orm";
import { withRlsContext } from "@/db/client";
import type { Role } from "@/db/schema";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { resolveRange, type ResolvedRange } from "@/lib/analytics/range";
import { getAnalytics } from "@/lib/analytics/service";
import { getSalesForecast, getAnomalies } from "@/lib/ai/service";
import { getMenuInsights } from "@/lib/ai/menuInsights";
import { getCustomerIntelligence } from "@/lib/ai/customerInsights";
import { getInventoryIntelligence } from "@/lib/ai/inventory";
import { addDaysToDate } from "@/lib/ai/stats";

/**
 * The ONLY way the AI assistant touches data.
 *
 * Safety properties (all enforced here, all tested):
 *  - READ-ONLY: every tool is a query. There is no tool that writes, prices,
 *    refunds, messages customers or changes the menu, so nothing the model
 *    says (or is tricked into saying) can cause an action.
 *  - TENANT-BOUND: the restaurant comes from the authenticated session via
 *    ToolContext. No tool input schema has a restaurant field and schemas
 *    are `.strict()`, so a model (or injected text) that tries to name
 *    another restaurant is rejected rather than ignored.
 *  - AUTHORISED: management roles only, checked on every call, not once per
 *    conversation.
 *  - NO UNBOUNDED ACCESS: no raw SQL, no table names, no free-form filters --
 *    only a fixed set of vetted aggregates with typed parameters.
 *  - MINIMAL PII: tool results carry no customer names, phones or emails.
 */

export interface ToolContext {
  restaurantId: string;
  timezone: string;
  role: Role;
  userId: string;
  now?: Date;
}

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

const rangeInput = z
  .object({
    preset: z.enum(["today", "yesterday", "last7", "last30", "custom"]).default("last7"),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict();
type RangeInput = z.infer<typeof rangeInput>;

const noInput = z.object({}).strict();

const rangeJsonSchema = {
  type: "object",
  properties: {
    preset: {
      type: "string",
      enum: ["today", "yesterday", "last7", "last30", "custom"],
      description: "Which period to report on. Defaults to last7.",
    },
    from: { type: "string", description: "YYYY-MM-DD, only when preset is custom" },
    to: { type: "string", description: "YYYY-MM-DD inclusive, only when preset is custom" },
  },
  additionalProperties: false,
};
const emptyJsonSchema = { type: "object", properties: {}, additionalProperties: false };

function rangeOf(ctx: ToolContext, input: RangeInput): ResolvedRange {
  return resolveRange(input.preset, ctx.timezone, { from: input.from, to: input.to, now: ctx.now });
}

interface ToolDef<S extends z.ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  jsonSchema: Record<string, unknown>;
  run: (ctx: ToolContext, input: z.infer<S>) => Promise<unknown>;
}

function tool<S extends z.ZodTypeAny>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

async function getOrderStats(ctx: ToolContext, range: ResolvedRange) {
  return withRlsContext({ restaurantId: ctx.restaurantId }, async (tx) => {
    const res = await tx.execute(
      sql`SELECT o.status AS status, count(*)::int AS n, coalesce(sum(o.total_cents),0)::float8 AS cents
          FROM orders o
          WHERE o.restaurant_id = ${ctx.restaurantId} AND o.placed_at >= ${range.start}
            AND o.placed_at < ${range.end}
          GROUP BY o.status ORDER BY n DESC`
    );
    const byStatus = (res.rows as Record<string, unknown>[]).map((r) => ({
      status: String(r.status),
      orders: Number(r.n),
      totalCents: Number(r.cents),
    }));
    const total = byStatus.reduce((a, s) => a + s.orders, 0);
    const cancelled = byStatus.find((s) => s.status === "CANCELLED")?.orders ?? 0;
    return {
      range: { start: range.start, end: range.end, timezone: range.timezone },
      totalOrders: total,
      byStatus,
      cancellationRatePct: total > 0 ? Math.round((cancelled / total) * 1000) / 10 : null,
    };
  });
}

async function compareRevenuePeriods(ctx: ToolContext) {
  const now = ctx.now ?? new Date();
  const today = resolveRange("today", ctx.timezone, { now }).days[0] as string;
  const curFrom = addDaysToDate(today, -6);
  const prevFrom = addDaysToDate(today, -13);
  const prevTo = addDaysToDate(today, -7);
  const cur = await getAnalytics(
    ctx.restaurantId,
    resolveRange("custom", ctx.timezone, { from: curFrom, to: today })
  );
  const prev = await getAnalytics(
    ctx.restaurantId,
    resolveRange("custom", ctx.timezone, { from: prevFrom, to: prevTo })
  );

  const rc = cur.summary.revenueCents;
  const rp = prev.summary.revenueCents;
  const oc = cur.summary.orderCount;
  const op = prev.summary.orderCount;
  const ac = oc > 0 ? rc / oc : 0;
  const ap = op > 0 ? rp / op : 0;

  // revenue change = (change in order count at the old average order value)
  //                + (change in average order value across the new order count).
  // Exact identity, so the two effects always sum to the real difference.
  const orderCountEffect = Math.round((oc - op) * ap);
  const aovEffect = Math.round(oc * (ac - ap));

  const itemMap = (rep: typeof cur) => new Map(rep.topItems.map((i) => [i.menuItemId, i]));
  const curItems = itemMap(cur);
  const itemChanges = prev.topItems
    .map((p) => ({
      name: p.name,
      previousUnits: p.quantity,
      currentUnits: curItems.get(p.menuItemId)?.quantity ?? 0,
    }))
    .map((x) => ({ ...x, change: x.currentUnits - x.previousUnits }))
    .filter((x) => x.change < 0)
    .sort((a, b) => a.change - b.change)
    .slice(0, 5);

  return {
    currentPeriod: { from: curFrom, to: today, days: 7 },
    previousPeriod: { from: prevFrom, to: prevTo, days: 7 },
    note: "The current period includes today, which may be only partly over.",
    revenueCents: { current: rc, previous: rp, change: rc - rp },
    orders: { current: oc, previous: op, change: oc - op },
    avgOrderValueCents: { current: Math.round(ac), previous: Math.round(ap) },
    effects: {
      fromFewerOrMoreOrdersCents: orderCountEffect,
      fromAverageOrderValueCents: aovEffect,
    },
    itemsSellingFewerAmongPreviousTop10: itemChanges,
    cancelledOrRefunded: {
      current: cur.summary.cancelledOrRefundedCount,
      previous: prev.summary.cancelledOrRefundedCount,
    },
  };
}

export const TOOLS = [
  tool({
    name: "get_sales_data",
    description:
      "Revenue, order count, average order value, discounts, tax, revenue by day and orders by hour for a period. Amounts are in paise (1/100 rupee).",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: async (ctx, input) => {
      const r = await getAnalytics(ctx.restaurantId, rangeOf(ctx, input));
      return { range: r.range, summary: r.summary, daily: r.daily, peakHours: r.peakHours };
    },
  }),
  tool({
    name: "get_order_data",
    description:
      "Order counts by status (including cancelled/refunded) and the cancellation rate for a period.",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: (ctx, input) => getOrderStats(ctx, rangeOf(ctx, input)),
  }),
  tool({
    name: "get_menu_performance",
    description:
      "Top and slowest items and category revenue for a period, plus (over the last 28 days) declining items, items worth promoting, frequently bought-together pairs, and margin availability.",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: async (ctx, input) => {
      const r = await getAnalytics(ctx.restaurantId, rangeOf(ctx, input));
      const m = await getMenuInsights(ctx.restaurantId, ctx.timezone, ctx.now);
      return {
        range: r.range,
        topItems: r.topItems,
        slowestItems: r.worstItems,
        categoryRevenue: r.categoryRevenue,
        last28Days: {
          declining: m.declining,
          promotionCandidates: m.promotionCandidates,
          boughtTogether: m.combos,
          margin: m.margin,
        },
      };
    },
  }),
  tool({
    name: "get_customer_metrics",
    description:
      "Repeat-customer rate for a period and customer segments (new, regular, loyal, at risk, lost) with average lifetime value. Contains no names or contact details.",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: async (ctx, input) => {
      const r = await getAnalytics(ctx.restaurantId, rangeOf(ctx, input));
      const c = await getCustomerIntelligence(ctx.restaurantId, ctx.now);
      return {
        range: r.range,
        inPeriod: r.customers,
        allTime: {
          totalCustomers: c.totalCustomers,
          segments: c.segments,
          avgLifetimeValueCents: c.avgLifetimeValueCents,
          repeatRate: c.repeatRate,
          atRiskCount: c.segments.AT_RISK,
        },
        disclaimer: c.disclaimer,
      };
    },
  }),
  tool({
    name: "get_coupon_metrics",
    description: "Coupon usage in a period: uses, discount given and revenue per coupon code.",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: async (ctx, input) => {
      const r = await getAnalytics(ctx.restaurantId, rangeOf(ctx, input));
      return { range: r.range, coupons: r.coupons, totalDiscountCents: r.summary.discountCents };
    },
  }),
  tool({
    name: "get_table_metrics",
    description: "Orders and revenue per table for a period, highest revenue first.",
    schema: rangeInput,
    jsonSchema: rangeJsonSchema,
    run: async (ctx, input) => {
      const r = await getAnalytics(ctx.restaurantId, rangeOf(ctx, input));
      return { range: r.range, tables: r.tables };
    },
  }),
  tool({
    name: "compare_revenue_periods",
    description:
      "Compares the last 7 days with the 7 days before: revenue, orders, average order value, how much of the change comes from order volume versus basket size, and items selling fewer units.",
    schema: noInput,
    jsonSchema: emptyJsonSchema,
    run: (ctx) => compareRevenuePeriods(ctx),
  }),
  tool({
    name: "get_forecast",
    description:
      "Statistical forecast of the next 7 days of sales, typical peak hours per weekday and expected item demand. Says so when there is not enough history.",
    schema: noInput,
    jsonSchema: emptyJsonSchema,
    run: (ctx) => getSalesForecast(ctx.restaurantId, ctx.timezone, ctx.now),
  }),
  tool({
    name: "get_anomalies",
    description:
      "Statistically unusual revenue days and changes in cancellation, discount and refund rates, plus staff cancellation patterns. These are items for human review, never accusations.",
    schema: noInput,
    jsonSchema: emptyJsonSchema,
    run: (ctx) => getAnomalies(ctx.restaurantId, ctx.timezone, ctx.now),
  }),
  tool({
    name: "get_inventory_status",
    description:
      "Whether inventory data is connected. Currently it is not, so no stock predictions exist.",
    schema: noInput,
    jsonSchema: emptyJsonSchema,
    run: async () => getInventoryIntelligence(),
  }),
];

export type ToolName = (typeof TOOLS)[number]["name"];

export function toolDefinitionsForLlm() {
  return TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.jsonSchema,
  }));
}

/**
 * Executes one tool call on behalf of the assistant. Authorisation and input
 * validation happen here on EVERY call, whatever the model asked for.
 */
export async function runTool(ctx: ToolContext, name: string, rawInput: unknown): Promise<unknown> {
  if (!MANAGEMENT_ROLES.includes(ctx.role)) {
    throw new ToolError("The assistant is limited to owners and managers.");
  }
  const def = TOOLS.find((t) => t.name === name);
  if (!def) throw new ToolError(`Unknown tool "${name}". Available: ${TOOLS.map((t) => t.name).join(", ")}`);

  const parsed = def.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ToolError(
      `Invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}`
    );
  }
  try {
    return await (def.run as (c: ToolContext, i: unknown) => Promise<unknown>)(ctx, parsed.data);
  } catch (err) {
    if (err instanceof Error && err.name === "InvalidRangeError") throw new ToolError(err.message);
    throw err;
  }
}
