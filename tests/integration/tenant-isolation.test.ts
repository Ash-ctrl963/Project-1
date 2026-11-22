import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import {
  getTenantContext,
  listMembershipsForUser,
  TenantAccessDeniedError,
} from "@/lib/tenant/context";
import { withRlsContext } from "@/db/client";
import { branches, memberships } from "@/db/schema";

describe("multi-tenant isolation", () => {
  beforeEach(resetDatabase);

  async function seedTwoRestaurants() {
    const ownerA = await registerRestaurantOwner({
      fullName: "Owner A",
      email: "owner-a@tenant-a.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant A Cafe",
    });
    const ownerB = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    return { ownerA, ownerB };
  }

  it("application layer: getTenantContext denies a user accessing another tenant", async () => {
    const { ownerA, ownerB } = await seedTwoRestaurants();

    // Owner A has no membership in Tenant B -- must be denied, not just
    // return empty/undefined data.
    await expect(
      getTenantContext(ownerA.user.id, ownerB.restaurant.id)
    ).rejects.toBeInstanceOf(TenantAccessDeniedError);
  });

  it("application layer: listMembershipsForUser never leaks another tenant's membership", async () => {
    const { ownerA, ownerB } = await seedTwoRestaurants();

    const membershipsForA = await listMembershipsForUser(ownerA.user.id);
    expect(membershipsForA).toHaveLength(1);
    expect(membershipsForA[0]!.restaurant.id).toBe(ownerA.restaurant.id);
    expect(membershipsForA.some((m) => m.restaurant.id === ownerB.restaurant.id)).toBe(
      false
    );
  });

  it("database layer: RLS hides other tenants' branches even with no WHERE clause at all", async () => {
    const { ownerA, ownerB } = await seedTwoRestaurants();

    // Deliberately un-scoped query -- simulates a bug where a developer
    // forgot the WHERE restaurant_id = ... clause. If RLS is doing its job,
    // Postgres itself restricts the rows regardless.
    const visibleToA = await withRlsContext(
      { restaurantId: ownerA.restaurant.id },
      (tx) => tx.select().from(branches)
    );

    expect(visibleToA).toHaveLength(1);
    expect(visibleToA[0]!.restaurantId).toBe(ownerA.restaurant.id);
    expect(visibleToA.some((b) => b.restaurantId === ownerB.restaurant.id)).toBe(false);
  });

  it("database layer: the membership bootstrap carve-out only exposes the caller's own rows", async () => {
    const { ownerA, ownerB } = await seedTwoRestaurants();

    // No restaurantId in context at all -- this is the exact shape of the
    // "which restaurant(s) am I in" bootstrap query. It must still be
    // scoped to the caller, not return every tenant's memberships.
    const visibleToA = await withRlsContext({ userId: ownerA.user.id }, (tx) =>
      tx.select().from(memberships)
    );

    expect(visibleToA).toHaveLength(1);
    expect(visibleToA[0]!.userId).toBe(ownerA.user.id);
    expect(visibleToA.some((m) => m.userId === ownerB.user.id)).toBe(false);
  });

  it("database layer: an unscoped, non-bypass context sees nothing (fails closed)", async () => {
    await seedTwoRestaurants();

    // No userId, no restaurantId, no bypass: this is what happens if a
    // request context is ever wired up incorrectly. It must fail closed
    // (zero rows) rather than defaulting to "see everything."
    const visible = await withRlsContext({}, (tx) => tx.select().from(branches));
    expect(visible).toHaveLength(0);
  });

  it("database layer: bypassRls is required to legitimately see across tenants", async () => {
    const { ownerA, ownerB } = await seedTwoRestaurants();

    const allBranches = await withRlsContext({ bypassRls: true }, (tx) =>
      tx.select().from(branches)
    );

    const restaurantIds = allBranches.map((b) => b.restaurantId).sort();
    expect(restaurantIds).toEqual(
      [ownerA.restaurant.id, ownerB.restaurant.id].sort()
    );
  });
});
