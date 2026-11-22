import { eq, and, desc, ne } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext } from "@/db/client";
import {
  staffRequests,
  tables,
  type StaffRequest,
  type StaffRequestStatus,
  type StaffRequestType,
} from "@/db/schema";
import { resolveTableByToken } from "@/lib/guest/resolve";
import { getOrderByTrackingToken } from "@/lib/orders/service";
import { publish } from "@/lib/realtime/bus";
import type { CreateStaffRequestInput } from "@/lib/validation/staffRequests";

export class StaffRequestNotFoundError extends Error {
  constructor() {
    super("Staff request not found");
    this.name = "StaffRequestNotFoundError";
  }
}

export class InvalidStaffRequestTransitionError extends Error {
  constructor(public readonly from: StaffRequestStatus, public readonly to: StaffRequestStatus) {
    super(`Cannot move a staff request from ${from} to ${to}`);
    this.name = "InvalidStaffRequestTransitionError";
  }
}

/** Requests only move forward; RESOLVED is terminal. */
export const ALLOWED_TRANSITIONS: Record<StaffRequestStatus, StaffRequestStatus[]> = {
  PENDING: ["ACKNOWLEDGED", "RESOLVED"],
  ACKNOWLEDGED: ["RESOLVED"],
  RESOLVED: [],
};

export interface StaffRequestWithTable extends StaffRequest {
  tableName: string;
}

interface Where {
  restaurantId: string;
  branchId: string;
  tableId: string;
  orderId: string | null;
}

async function insertRequest(
  where: Where,
  type: StaffRequestType,
  note: string | undefined
): Promise<StaffRequest> {
  return withRlsContext({ restaurantId: where.restaurantId }, async (tx) => {
    // A guest asking for the same thing twice shouldn't flood the floor:
    // reuse the open request of this type for this table.
    const [open] = await tx
      .select()
      .from(staffRequests)
      .where(
        and(
          eq(staffRequests.tableId, where.tableId),
          eq(staffRequests.type, type),
          ne(staffRequests.status, "RESOLVED")
        )
      )
      .limit(1);
    if (open) return open;

    const [created] = await tx
      .insert(staffRequests)
      .values({
        id: createId(),
        restaurantId: where.restaurantId,
        branchId: where.branchId,
        tableId: where.tableId,
        orderId: where.orderId,
        type,
        note: note ?? null,
      })
      .returning();
    if (!created) throw new Error("Failed to create staff request");

    // Asking for the bill is also a table-state signal for the floor.
    if (type === "REQUEST_BILL") {
      await tx
        .update(tables)
        .set({ status: "BILL_REQUESTED", updatedAt: new Date() })
        .where(and(eq(tables.id, where.tableId), eq(tables.restaurantId, where.restaurantId)));
      await publish(tx, {
        type: "table.updated",
        restaurantId: where.restaurantId,
        tableId: where.tableId,
      });
    }

    await publish(tx, {
      type: "staff_request.created",
      restaurantId: where.restaurantId,
      requestId: created.id,
    });
    return created;
  });
}

/** Guest scanning a table QR: slug + table token identify the table. */
export async function createStaffRequest(
  slug: string,
  input: CreateStaffRequestInput
): Promise<StaffRequest> {
  const { restaurant, branch, table } = await resolveTableByToken(slug, input.tableToken);
  return insertRequest(
    { restaurantId: restaurant.id, branchId: branch.id, tableId: table.id, orderId: null },
    input.type,
    input.note
  );
}

/** Guest on an order tracking page: the order tells us the table. */
export async function createStaffRequestFromTrackingToken(
  trackingToken: string,
  type: StaffRequestType,
  note?: string
): Promise<StaffRequest> {
  const { order } = await getOrderByTrackingToken(trackingToken);
  return insertRequest(
    {
      restaurantId: order.restaurantId,
      branchId: order.branchId,
      tableId: order.tableId,
      orderId: order.id,
    },
    type,
    note
  );
}

/** Staff-side: open requests first (oldest first), optionally resolved ones too. */
export async function listStaffRequests(
  restaurantId: string,
  options: { includeResolved?: boolean } = {}
): Promise<StaffRequestWithTable[]> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const rows = await tx
      .select({ request: staffRequests, tableName: tables.name })
      .from(staffRequests)
      .innerJoin(tables, eq(tables.id, staffRequests.tableId))
      .where(
        options.includeResolved
          ? eq(staffRequests.restaurantId, restaurantId)
          : and(eq(staffRequests.restaurantId, restaurantId), ne(staffRequests.status, "RESOLVED"))
      )
      .orderBy(desc(staffRequests.createdAt))
      .limit(200);
    return rows.map((r) => ({ ...r.request, tableName: r.tableName }));
  });
}

export async function updateStaffRequestStatus(
  restaurantId: string,
  requestId: string,
  toStatus: StaffRequestStatus,
  actorUserId: string
): Promise<StaffRequest> {
  return withRlsContext({ restaurantId }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(staffRequests)
      .where(and(eq(staffRequests.id, requestId), eq(staffRequests.restaurantId, restaurantId)))
      .limit(1);
    if (!existing) throw new StaffRequestNotFoundError();

    if (!ALLOWED_TRANSITIONS[existing.status].includes(toStatus)) {
      throw new InvalidStaffRequestTransitionError(existing.status, toStatus);
    }

    const now = new Date();
    const [updated] = await tx
      .update(staffRequests)
      .set({
        status: toStatus,
        handledByUserId: actorUserId,
        ...(toStatus === "ACKNOWLEDGED" ? { acknowledgedAt: now } : {}),
        ...(toStatus === "RESOLVED"
          ? { resolvedAt: now, acknowledgedAt: existing.acknowledgedAt ?? now }
          : {}),
        updatedAt: now,
      })
      .where(eq(staffRequests.id, requestId))
      .returning();
    if (!updated) throw new StaffRequestNotFoundError();

    await publish(tx, {
      type: "staff_request.updated",
      restaurantId,
      requestId,
      status: toStatus,
    });
    return updated;
  });
}
