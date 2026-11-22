import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import { createTable, getTableById, markTableOrderingIfIdle, updateTable } from "@/lib/tables/service";
import { createCategory } from "@/lib/menu/categories";
import { createMenuItem } from "@/lib/menu/items";
import { placeOrder } from "@/lib/orders/service";
import {
  createStaffRequest,
  createStaffRequestFromTrackingToken,
  listStaffRequests,
  updateStaffRequestStatus,
  StaffRequestNotFoundError,
  InvalidStaffRequestTransitionError,
} from "@/lib/staffRequests/service";
import { InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { OrderNotFoundError } from "@/lib/orders/service";
import { withRlsContext } from "@/db/client";
import { staffRequests } from "@/db/schema";

async function seed(overrides?: { email?: string; name?: string }) {
  const { user, restaurant, branch } = await registerRestaurantOwner({
    fullName: "Asha Rao",
    email: overrides?.email ?? "asha@bistro-one.test",
    password: "SuperSecret123!",
    restaurantName: overrides?.name ?? "Bistro One",
  });
  const { table, activeToken } = await createTable(restaurant.id, {
    branchId: branch.id,
    name: "T1",
  });
  const category = await createCategory(restaurant.id, { name: "Coffee" });
  const { item } = await createMenuItem(restaurant.id, {
    categoryId: category.id,
    name: "Espresso",
    priceCents: 10000,
    taxRateBasisPoints: 500,
  } as never);
  return { user, restaurant, branch, table, token: activeToken!.token, item };
}

describe("guest staff requests", () => {
  beforeEach(resetDatabase);

  it("creates a PENDING request for the scanned table", async () => {
    const s = await seed();
    const req = await createStaffRequest(s.restaurant.slug, {
      tableToken: s.token,
      type: "CALL_STAFF",
      note: "Need a high chair",
    });
    expect(req.status).toBe("PENDING");
    expect(req.type).toBe("CALL_STAFF");
    expect(req.tableId).toBe(s.table.id);
    expect(req.restaurantId).toBe(s.restaurant.id);
    expect(req.orderId).toBeNull();
  });

  it("rejects an invalid or mismatched table token", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await expect(
      createStaffRequest(a.restaurant.slug, { tableToken: "not-a-real-token-xx", type: "WATER" })
    ).rejects.toBeInstanceOf(InvalidOrderingLinkError);
    // Tenant B's valid token under tenant A's slug must not resolve.
    await expect(
      createStaffRequest(a.restaurant.slug, { tableToken: b.token, type: "WATER" })
    ).rejects.toBeInstanceOf(InvalidOrderingLinkError);
  });

  it("de-duplicates an open request of the same type for the same table", async () => {
    const s = await seed();
    const one = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    const two = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    expect(two.id).toBe(one.id);
    const list = await listStaffRequests(s.restaurant.id);
    expect(list).toHaveLength(1);
  });

  it("allows a new request once the previous one is resolved", async () => {
    const s = await seed();
    const one = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    await updateStaffRequestStatus(s.restaurant.id, one.id, "RESOLVED", s.user.id);
    const two = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    expect(two.id).not.toBe(one.id);
  });

  it("different request types on one table are independent", async () => {
    const s = await seed();
    await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "CALL_STAFF" });
    expect(await listStaffRequests(s.restaurant.id)).toHaveLength(2);
  });

  it("REQUEST_BILL moves the table to BILL_REQUESTED", async () => {
    const s = await seed();
    await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "REQUEST_BILL" });
    const { table } = await getTableById(s.restaurant.id, s.table.id);
    expect(table.status).toBe("BILL_REQUESTED");
  });

  it("other request types leave the table status alone", async () => {
    const s = await seed();
    await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "CALL_STAFF" });
    const { table } = await getTableById(s.restaurant.id, s.table.id);
    expect(table.status).toBe("AVAILABLE");
  });
});

describe("staff requests from an order tracking page", () => {
  beforeEach(resetDatabase);

  it("links the request to the order and its table", async () => {
    const s = await seed();
    const order = await placeOrder(s.restaurant.slug, {
      tableToken: s.token,
      items: [{ menuItemId: s.item.id, addonIds: [], quantity: 1 }],
    });
    const req = await createStaffRequestFromTrackingToken(order.trackingToken, "REQUEST_BILL");
    expect(req.orderId).toBe(order.id);
    expect(req.tableId).toBe(s.table.id);
    const { table } = await getTableById(s.restaurant.id, s.table.id);
    expect(table.status).toBe("BILL_REQUESTED");
  });

  it("rejects an unknown tracking token", async () => {
    await seed();
    await expect(
      createStaffRequestFromTrackingToken("x".repeat(32), "CALL_STAFF")
    ).rejects.toBeInstanceOf(OrderNotFoundError);
  });
});

describe("handling staff requests", () => {
  beforeEach(resetDatabase);

  it("moves PENDING -> ACKNOWLEDGED -> RESOLVED and records who/when", async () => {
    const s = await seed();
    const req = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "CALL_STAFF" });

    const ack = await updateStaffRequestStatus(s.restaurant.id, req.id, "ACKNOWLEDGED", s.user.id);
    expect(ack.status).toBe("ACKNOWLEDGED");
    expect(ack.acknowledgedAt).not.toBeNull();
    expect(ack.handledByUserId).toBe(s.user.id);

    const done = await updateStaffRequestStatus(s.restaurant.id, req.id, "RESOLVED", s.user.id);
    expect(done.status).toBe("RESOLVED");
    expect(done.resolvedAt).not.toBeNull();
  });

  it("allows PENDING -> RESOLVED directly and backfills acknowledgedAt", async () => {
    const s = await seed();
    const req = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    const done = await updateStaffRequestStatus(s.restaurant.id, req.id, "RESOLVED", s.user.id);
    expect(done.acknowledgedAt).not.toBeNull();
  });

  it("refuses to move backwards or out of RESOLVED", async () => {
    const s = await seed();
    const req = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    await updateStaffRequestStatus(s.restaurant.id, req.id, "ACKNOWLEDGED", s.user.id);
    await expect(
      updateStaffRequestStatus(s.restaurant.id, req.id, "PENDING", s.user.id)
    ).rejects.toBeInstanceOf(InvalidStaffRequestTransitionError);
    await updateStaffRequestStatus(s.restaurant.id, req.id, "RESOLVED", s.user.id);
    await expect(
      updateStaffRequestStatus(s.restaurant.id, req.id, "ACKNOWLEDGED", s.user.id)
    ).rejects.toBeInstanceOf(InvalidStaffRequestTransitionError);
  });

  it("hides resolved requests unless asked", async () => {
    const s = await seed();
    const req = await createStaffRequest(s.restaurant.slug, { tableToken: s.token, type: "WATER" });
    await updateStaffRequestStatus(s.restaurant.id, req.id, "RESOLVED", s.user.id);
    expect(await listStaffRequests(s.restaurant.id)).toHaveLength(0);
    const all = await listStaffRequests(s.restaurant.id, { includeResolved: true });
    expect(all).toHaveLength(1);
    expect(first(all).tableName).toBe("T1");
  });
});

describe("tenant isolation for staff requests", () => {
  beforeEach(resetDatabase);

  it("one restaurant cannot list or update another's requests", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    const req = await createStaffRequest(a.restaurant.slug, { tableToken: a.token, type: "CALL_STAFF" });

    expect(await listStaffRequests(b.restaurant.id)).toHaveLength(0);
    await expect(
      updateStaffRequestStatus(b.restaurant.id, req.id, "ACKNOWLEDGED", b.user.id)
    ).rejects.toBeInstanceOf(StaffRequestNotFoundError);
  });

  it("RLS hides staff_requests even from raw queries scoped to another tenant", async () => {
    const a = await seed();
    const b = await seed({ email: "b@other.test", name: "Other Place" });
    await createStaffRequest(a.restaurant.slug, { tableToken: a.token, type: "CALL_STAFF" });

    const seenByB = await withRlsContext({ restaurantId: b.restaurant.id }, (tx) =>
      tx.select().from(staffRequests)
    );
    expect(seenByB).toHaveLength(0);
    const seenByNone = await withRlsContext({}, (tx) => tx.select().from(staffRequests));
    expect(seenByNone).toHaveLength(0);
    const seenByA = await withRlsContext({ restaurantId: a.restaurant.id }, (tx) =>
      tx.select().from(staffRequests).where(eq(staffRequests.restaurantId, a.restaurant.id))
    );
    expect(seenByA).toHaveLength(1);
  });
});

describe("markTableOrderingIfIdle", () => {
  beforeEach(resetDatabase);

  it("moves an AVAILABLE table to ORDERING", async () => {
    const s = await seed();
    expect(await markTableOrderingIfIdle(s.restaurant.id, s.table.id, "AVAILABLE")).toBe(true);
    const { table } = await getTableById(s.restaurant.id, s.table.id);
    expect(table.status).toBe("ORDERING");
  });

  it("does not drag a busy table backwards", async () => {
    const s = await seed();
    await updateTable(s.restaurant.id, s.table.id, { status: "PREPARING" });
    expect(await markTableOrderingIfIdle(s.restaurant.id, s.table.id, "PREPARING")).toBe(false);
    // Even with a stale caller-supplied status, SQL re-checks the real one.
    expect(await markTableOrderingIfIdle(s.restaurant.id, s.table.id, "AVAILABLE")).toBe(false);
    const { table } = await getTableById(s.restaurant.id, s.table.id);
    expect(table.status).toBe("PREPARING");
  });
});
