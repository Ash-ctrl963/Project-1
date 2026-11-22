import { getSalesForecast, getAnomalies } from "@/lib/ai/service";
import { getMenuInsights } from "@/lib/ai/menuInsights";
import { getCustomerIntelligence } from "@/lib/ai/customerInsights";
import { getInventoryIntelligence } from "@/lib/ai/inventory";

/** Everything the Insights page shows, from the deterministic layer (no LLM). */
export async function getInsights(restaurantId: string, timezone: string, now = new Date()) {
  const [forecast, anomalies, menu, customers] = await Promise.all([
    getSalesForecast(restaurantId, timezone, now),
    getAnomalies(restaurantId, timezone, now),
    getMenuInsights(restaurantId, timezone, now),
    getCustomerIntelligence(restaurantId, now),
  ]);
  return { forecast, anomalies, menu, customers, inventory: getInventoryIntelligence() };
}

export type Insights = Awaited<ReturnType<typeof getInsights>>;
