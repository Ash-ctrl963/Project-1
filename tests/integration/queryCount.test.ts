import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { pool } from "@/db/client";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable, listTables } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem, listMenuItems } from "@/lib/menu/items";
import { placeOrder, listOrders } from "@/lib/orders/service";
import { getPublicMenu } from "@/lib/guest/menu";
import { createVariant } from "@/lib/menu/variants";
import { createAddon } from "@/lib/menu/addons";

let active: { n: number } | null = null;

/**
 * Counts statements the pool actually sends to Postgres while `fn` runs.
 * Pooled clients are reused across calls, so the patch is installed once per
 * client and increments whichever counter is currently active.
 */
async function countQueries(fn: () => Promise<unknown>): Promise<number> {
  const origConnect = pool.connect.bind(pool);
  const origQuery = pool.query.bind(pool);
  const counter = { n: 0 };
  (pool as any).connect = async (...args: any[]) => {
    const client = await (origConnect as any)(...args);
    if (!client.__counted) {
      const q = client.query.bind(client);
      client.query = (...a: any[]) => {
        if (active) active.n++;
        return q(...a);
      };
      client.__counted = true;
    }
    return client;
  };
  (pool as any).query = (...a: any[]) => {
    if (active) active.n++;
    return (origQuery as any)(...a);
  };
  active = counter;
  try {
    await fn();
  } finally {
    active = null;
    (pool as any).connect = origConnect;
    (pool as any).query = origQuery;
  }
  return counter.n;
}

async function seed(orderCount: number, tableCount: number) {
  const { restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: "asha@perf.test",
    password: "SuperSecret123!",
    restaurantName: "Perf Cafe",
  });
  const tokens: string[] = [];
  for (let i = 0; i < tableCount; i++) {
    const t = await createTable(restaurant.id, { branchId: branch.id, name: `T${i + 1}` });
    tokens.push(t.activeToken!.token);
  }
  const cat = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: cat.id,
    name: "Espresso",
    priceCents: 10000,
    taxRateBasisPoints: 0,
  } as never);
  for (let i = 0; i < orderCount; i++) {
    await placeOrder(restaurant.slug, {
      tableToken: tokens[i % tokens.length]!,
      items: [{ menuItemId: item.id, addonIds: [], quantity: 1 }],
    });
  }
  return restaurant;
}

describe("staff list endpoints use a constant number of queries", () => {
  beforeEach(resetDatabase);

  it("listOrders does not issue queries per order", async () => {
    const r = await seed(30, 3);
    const q = await countQueries(() => listOrders(r.id));
    // Fixed cost (tx control + orders + items + addons + events + set_config),
    // independent of how many orders there are.
    expect(q).toBeLessThanOrEqual(12);
  });

  it("listTables does not issue queries per table", async () => {
    const r = await seed(0, 25);
    const q = await countQueries(() => listTables(r.id));
    expect(q).toBeLessThanOrEqual(8);
  });
});

describe("the guest menu (hit by every QR/NFC scan)", () => {
  beforeEach(resetDatabase);

  it("uses a constant number of queries however many items it has, and keeps ordering", async () => {
    const r = await seed(0, 1);
    const cat = await createCategory(r.id, { name: "Mains" });
    for (let i = 0; i < 40; i++) {
      const { item } = await createMenuItem(r.id, {
        categoryId: cat.id,
        name: `Dish ${String(i).padStart(2, "0")}`,
        priceCents: 10000 + i,
        taxRateBasisPoints: 0,
      } as never);
      await createVariant(r.id, item.id, { name: "Large", priceCents: 12000 });
      await createAddon(r.id, item.id, { name: "Extra", priceCents: 500 });
    }
    const adminQ = await countQueries(() => listMenuItems(r.id));
    expect(adminQ).toBeLessThanOrEqual(10); // staff menu manager: same rule
    const q = await countQueries(() => getPublicMenu(r.id));
    expect(q).toBeLessThanOrEqual(10); // fixed cost, not ~80+
    const menu = await getPublicMenu(r.id);
    const mains = menu.find((c) => c.category.name === "Mains")!;
    expect(mains.items).toHaveLength(40);
    expect(mains.items.every((i) => i.variants.length === 1 && i.addons.length === 1)).toBe(true);
  });
});
