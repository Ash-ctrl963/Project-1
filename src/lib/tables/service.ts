import { eq, and, inArray } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, type Tx } from "@/db/client";
import { tables, tableTokens, branches, type TableStatus } from "@/db/schema";
import { publish } from "@/lib/realtime/bus";
import { generateTableToken } from "@/lib/tables/tokens";
import type { CreateTableInput, UpdateTableInput } from "@/lib/validation/tables";

export class TableNameConflictError extends Error {
  constructor() {
    super("A table with this name already exists in this branch");
    this.name = "TableNameConflictError";
  }
}

export class TableNotFoundError extends Error {
  constructor() {
    super("Table not found");
    this.name = "TableNotFoundError";
  }
}

export class BranchNotInRestaurantError extends Error {
  constructor() {
    super("That branch does not belong to this restaurant");
    this.name = "BranchNotInRestaurantError";
  }
}

export interface TableWithToken {
  table: typeof tables.$inferSelect;
  activeToken: typeof tableTokens.$inferSelect | null;
}

async function attachActiveTokens(
  tx: Tx,
  rows: (typeof tables.$inferSelect)[]
): Promise<TableWithToken[]> {
  if (rows.length === 0) return [];
  // One query for all tables' active tokens (was one per table).
  const tokens = await tx
    .select()
    .from(tableTokens)
    .where(
      and(
        inArray(
          tableTokens.tableId,
          rows.map((t) => t.id)
        ),
        eq(tableTokens.isActive, true)
      )
    );
  const byTable = new Map(tokens.map((t) => [t.tableId, t]));
  return rows.map((table) => ({ table, activeToken: byTable.get(table.id) ?? null }));
}

export async function listTables(
  restaurantId: string,
  branchId?: string
): Promise<TableWithToken[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const rows = await tx
      .select()
      .from(tables)
      .where(
        branchId
          ? and(eq(tables.restaurantId, restaurantId), eq(tables.branchId, branchId))
          : eq(tables.restaurantId, restaurantId)
      );
    return attachActiveTokens(tx, rows);
  });
}

export async function getTableById(
  restaurantId: string,
  tableId: string
): Promise<TableWithToken> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [table] = await tx
      .select()
      .from(tables)
      .where(and(eq(tables.id, tableId), eq(tables.restaurantId, restaurantId)))
      .limit(1);
    if (!table) throw new TableNotFoundError();
    const [result] = await attachActiveTokens(tx, [table]);
    if (!result) throw new TableNotFoundError();
    return result;
  });
}

export async function createTable(
  restaurantId: string,
  input: CreateTableInput
): Promise<TableWithToken> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, input.branchId), eq(branches.restaurantId, restaurantId)))
      .limit(1);
    if (!branch) throw new BranchNotInRestaurantError();

    const [existing] = await tx
      .select({ id: tables.id })
      .from(tables)
      .where(and(eq(tables.branchId, input.branchId), eq(tables.name, input.name)))
      .limit(1);
    if (existing) throw new TableNameConflictError();

    const [table] = await tx
      .insert(tables)
      .values({
        id: createId(),
        restaurantId,
        branchId: input.branchId,
        name: input.name,
        capacity: input.capacity ?? null,
        section: input.section ?? null,
      })
      .returning();
    if (!table) throw new Error("Failed to create table");

    const [activeToken] = await tx
      .insert(tableTokens)
      .values({
        id: createId(),
        restaurantId,
        tableId: table.id,
        token: generateTableToken(),
      })
      .returning();
    if (!activeToken) throw new Error("Failed to create table token");

    return { table, activeToken };
  });
}

export async function updateTable(
  restaurantId: string,
  tableId: string,
  input: UpdateTableInput
): Promise<TableWithToken> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(tables)
      .where(and(eq(tables.id, tableId), eq(tables.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new TableNotFoundError();

    if (input.name && input.name !== existing.name) {
      const [conflict] = await tx
        .select({ id: tables.id })
        .from(tables)
        .where(and(eq(tables.branchId, existing.branchId), eq(tables.name, input.name)))
        .limit(1);
      if (conflict) throw new TableNameConflictError();
    }

    const [updated] = await tx
      .update(tables)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
        ...(input.section !== undefined ? { section: input.section } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tables.id, tableId))
      .returning();
    if (!updated) throw new TableNotFoundError();

    const [activeToken] = await tx
      .select()
      .from(tableTokens)
      .where(and(eq(tableTokens.tableId, tableId), eq(tableTokens.isActive, true)))
      .limit(1);

    return { table: updated, activeToken: activeToken ?? null };
  });
}

/**
 * Invalidates the table's current QR/NFC token and issues a new one -- for
 * a lost/compromised printed code, or routine rotation. The old token stops
 * resolving immediately; nothing about the table itself changes.
 */
export async function rotateTableToken(
  restaurantId: string,
  tableId: string
): Promise<typeof tableTokens.$inferSelect> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [table] = await tx
      .select({ id: tables.id })
      .from(tables)
      .where(and(eq(tables.id, tableId), eq(tables.restaurantId, restaurantId)))
      .limit(1);
    if (!table) throw new TableNotFoundError();

    await tx
      .update(tableTokens)
      .set({ isActive: false, revokedAt: new Date() })
      .where(and(eq(tableTokens.tableId, tableId), eq(tableTokens.isActive, true)));

    const [newToken] = await tx
      .insert(tableTokens)
      .values({
        id: createId(),
        restaurantId,
        tableId,
        token: generateTableToken(),
      })
      .returning();
    if (!newToken) throw new Error("Failed to create table token");
    return newToken;
  });
}

/**
 * Marks a table ORDERING when a guest opens its menu, but only if it is
 * idle (AVAILABLE or OCCUPIED). A table already ORDERED / PREPARING / READY
 * / BILL_REQUESTED must not be dragged backwards just because a second
 * guest scanned the same QR code. Best-effort by design: callers must not
 * let a failure here break the guest's page load.
 */
export async function markTableOrderingIfIdle(
  restaurantId: string,
  tableId: string,
  currentStatus: TableStatus
): Promise<boolean> {
  if (currentStatus !== "AVAILABLE" && currentStatus !== "OCCUPIED") return false;
  return withRlsContext({ restaurantId }, async (tx) => {
    const updated = await tx
      .update(tables)
      .set({ status: "ORDERING", updatedAt: new Date() })
      .where(
        and(
          eq(tables.id, tableId),
          eq(tables.restaurantId, restaurantId),
          // Re-check in SQL: the status we were handed may be stale.
          inArray(tables.status, ["AVAILABLE", "OCCUPIED"])
        )
      )
      .returning({ id: tables.id });
    if (updated.length === 0) return false;
    await publish(tx, { type: "table.updated", restaurantId, tableId });
    return true;
  });
}
