/**
 * Inventory intelligence. Inventory management is NOT implemented in this
 * platform, and the spec says not to fabricate inventory data -- so this
 * reports exactly that, and documents what will light up once stock data is
 * connected. It never returns a made-up stockout prediction.
 */
export interface InventoryIntelligence {
  status: "NOT_CONNECTED";
  message: string;
  willSupportWhenConnected: string[];
  itemDemandProxy: string;
}

export function getInventoryIntelligence(): InventoryIntelligence {
  return {
    status: "NOT_CONNECTED",
    message:
      "No inventory or ingredient data is connected, so stockout, wastage and purchasing predictions are unavailable. Nothing is estimated.",
    willSupportWhenConnected: [
      "Stockout prediction",
      "Ingredient demand",
      "Abnormal consumption",
      "Wastage",
      "Purchasing requirements",
    ],
    itemDemandProxy:
      "Item-level demand forecasts (in Sales forecast) are based on what was sold, and can be used as a starting point once recipes/stock are recorded.",
  };
}
