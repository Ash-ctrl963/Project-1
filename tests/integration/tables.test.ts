import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { listBranches, createBranch } from "@/lib/branches/service";
import {
  createTable,
  updateTable,
  rotateTableToken,
  listTables,
  TableNameConflictError,
  BranchNotInRestaurantError,
  TableNotFoundError,
} from "@/lib/tables/service";
import { withRlsContext } from "@/db/client";
import { tables, tableTokens } from "@/db/schema";
import { eq } from "drizzle-orm";

describe("table management", () => {
  beforeEach(resetDatabase);

  async function seedRestaurantWithBranch() {
    const { restaurant } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    const mainBranch = first(await listBranches(restaurant.id));
    return { restaurant, mainBranch };
  }

  it("creates a table with exactly one active token", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();

    const { table, activeToken } = await createTable(restaurant.id, {
      branchId: mainBranch.id,
      name: "Table 1",
      capacity: 4,
      section: "Indoor",
    });

    expect(table.status).toBe("AVAILABLE");
    expect(table.isActive).toBe(true);
    expect(activeToken).not.toBeNull();
    expect(activeToken!.isActive).toBe(true);
    expect(activeToken!.token.length).toBeGreaterThan(20); // high-entropy, not a guessable id
  });

  it("rejects a duplicate table name within the same branch", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();
    await createTable(restaurant.id, { branchId: mainBranch.id, name: "Table 1" });

    await expect(
      createTable(restaurant.id, { branchId: mainBranch.id, name: "Table 1" })
    ).rejects.toBeInstanceOf(TableNameConflictError);
  });

  it("allows the same table name in a different branch of the same restaurant", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();
    const patio = await createBranch(restaurant.id, { name: "Patio" });

    await createTable(restaurant.id, { branchId: mainBranch.id, name: "Table 1" });
    const patioTable = await createTable(restaurant.id, {
      branchId: patio.id,
      name: "Table 1",
    });
    expect(patioTable.table.branchId).toBe(patio.id);
  });

  it("rejects creating a table in a branch that belongs to another restaurant", async () => {
    const { restaurant: restaurantA } = await seedRestaurantWithBranch();
    const { mainBranch: branchB } = await seedRestaurantWithBranch2();

    await expect(
      createTable(restaurantA.id, { branchId: branchB.id, name: "Table 1" })
    ).rejects.toBeInstanceOf(BranchNotInRestaurantError);

    async function seedRestaurantWithBranch2() {
      const { restaurant } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      const mainBranch = first(await listBranches(restaurant.id));
      return { restaurant, mainBranch };
    }
  });

  it("updates status, capacity, section, and isActive", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();
    const { table } = await createTable(restaurant.id, {
      branchId: mainBranch.id,
      name: "Table 1",
    });

    const result = await updateTable(restaurant.id, table.id, {
      status: "OCCUPIED",
      capacity: 6,
      section: "Rooftop",
    });
    expect(result.table.status).toBe("OCCUPIED");
    expect(result.table.capacity).toBe(6);
    expect(result.table.section).toBe("Rooftop");

    const deactivated = await updateTable(restaurant.id, table.id, { isActive: false });
    expect(deactivated.table.isActive).toBe(false);
  });

  it("throws TableNotFoundError when updating a table id from another restaurant", async () => {
    const { restaurant: restaurantA } = await seedRestaurantWithBranch();
    const { restaurant: restaurantB, mainBranch: branchB } = await (async () => {
      const { restaurant } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      const mainBranch = first(await listBranches(restaurant.id));
      return { restaurant, mainBranch };
    })();
    const { table: tableB } = await createTable(restaurantB.id, {
      branchId: branchB.id,
      name: "Table 1",
    });

    await expect(
      updateTable(restaurantA.id, tableB.id, { status: "OCCUPIED" })
    ).rejects.toBeInstanceOf(TableNotFoundError);
  });

  it("rotating a table's token deactivates the old one and issues a fresh one", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();
    const { table, activeToken: original } = await createTable(restaurant.id, {
      branchId: mainBranch.id,
      name: "Table 1",
    });

    const rotated = await rotateTableToken(restaurant.id, table.id);
    expect(rotated.token).not.toBe(original!.token);
    expect(rotated.isActive).toBe(true);

    const allTokens = await withRlsContext({ restaurantId: restaurant.id }, (tx) =>
      tx.select().from(tableTokens).where(eq(tableTokens.tableId, table.id))
    );
    expect(allTokens).toHaveLength(2);
    const oldToken = allTokens.find((t) => t.id === original!.id);
    expect(oldToken?.isActive).toBe(false);
    expect(oldToken?.revokedAt).not.toBeNull();
  });

  it("database layer: RLS hides another tenant's tables and tokens even with no WHERE clause", async () => {
    const { restaurant: restaurantA, mainBranch: branchA } = await seedRestaurantWithBranch();
    const { restaurant: restaurantB } = await (async () => {
      const { restaurant } = await registerRestaurantOwner({
        fullName: "Owner B",
        email: "owner-b@tenant-b.test",
        password: "SuperSecret123!",
        restaurantName: "Tenant B Diner",
      });
      return { restaurant };
    })();
    const branchB = first(await listBranches(restaurantB.id));
    await createTable(restaurantA.id, { branchId: branchA.id, name: "Table 1" });
    await createTable(restaurantB.id, { branchId: branchB.id, name: "Table 1" });

    const visibleTables = await withRlsContext({ restaurantId: restaurantA.id }, (tx) =>
      tx.select().from(tables)
    );
    expect(visibleTables).toHaveLength(1);
    expect(first(visibleTables).restaurantId).toBe(restaurantA.id);

    const visibleTokens = await withRlsContext({ restaurantId: restaurantA.id }, (tx) =>
      tx.select().from(tableTokens)
    );
    expect(visibleTokens).toHaveLength(1);
    expect(first(visibleTokens).restaurantId).toBe(restaurantA.id);
  });

  it("listTables filters by branch when a branchId is given", async () => {
    const { restaurant, mainBranch } = await seedRestaurantWithBranch();
    const patio = await createBranch(restaurant.id, { name: "Patio" });
    await createTable(restaurant.id, { branchId: mainBranch.id, name: "Table 1" });
    await createTable(restaurant.id, { branchId: patio.id, name: "Table 1" });

    const patioOnly = await listTables(restaurant.id, patio.id);
    expect(patioOnly).toHaveLength(1);
    expect(first(patioOnly).table.branchId).toBe(patio.id);

    const all = await listTables(restaurant.id);
    expect(all).toHaveLength(2);
  });
});

describe("per-table ordering links (QR / NFC)", () => {
  beforeEach(resetDatabase);

  it("gives every table its own distinct ordering URL, and rotation invalidates the old one", async () => {
    const { buildOrderingUrl } = await import("@/lib/tables/tokens");
    const { resolveTableByToken, InvalidOrderingLinkError } = await import("@/lib/guest/resolve");
    const { registerRestaurantOwner } = await import("@/lib/auth/registerOwner");
    const { createTable, rotateTableToken } = await import("@/lib/tables/service");

    const { restaurant, branch } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "nfc@bistro.test",
      password: "SuperSecret123!",
      restaurantName: "NFC Bistro",
    });
    const t1 = await createTable(restaurant.id, { branchId: branch.id, name: "T1" });
    const t2 = await createTable(restaurant.id, { branchId: branch.id, name: "T2" });

    const url1 = buildOrderingUrl(restaurant.slug, t1.activeToken!.token);
    const url2 = buildOrderingUrl(restaurant.slug, t2.activeToken!.token);
    expect(url1).not.toBe(url2);

    // Each tag/QR resolves to exactly its own table.
    expect((await resolveTableByToken(restaurant.slug, t1.activeToken!.token)).table.id).toBe(t1.table.id);
    expect((await resolveTableByToken(restaurant.slug, t2.activeToken!.token)).table.id).toBe(t2.table.id);

    // A re-issued link kills the printed one (lost/compromised tag).
    await rotateTableToken(restaurant.id, t1.table.id);
    await expect(
      resolveTableByToken(restaurant.slug, t1.activeToken!.token)
    ).rejects.toBeInstanceOf(InvalidOrderingLinkError);
  });
});
