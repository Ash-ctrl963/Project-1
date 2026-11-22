import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import { first } from "../helpers/assert";
import { registerRestaurantOwner } from "@/lib/auth/registerOwner";
import {
  listBranches,
  createBranch,
  updateBranch,
  BranchNameConflictError,
  BranchNotFoundError,
} from "@/lib/branches/service";

describe("branch management", () => {
  beforeEach(resetDatabase);

  async function seedRestaurant() {
    return registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
  }

  it("registration seeds exactly one 'Main Branch'", async () => {
    const { restaurant } = await seedRestaurant();
    const branches = await listBranches(restaurant.id);
    expect(branches).toHaveLength(1);
    expect(first(branches).name).toBe("Main Branch");
  });

  it("creates an additional branch", async () => {
    const { restaurant } = await seedRestaurant();
    const branch = await createBranch(restaurant.id, { name: "Downtown" });
    expect(branch.name).toBe("Downtown");
    expect(branch.restaurantId).toBe(restaurant.id);

    const branches = await listBranches(restaurant.id);
    expect(branches.map((b) => b.name).sort()).toEqual(["Downtown", "Main Branch"]);
  });

  it("rejects a duplicate branch name within the same restaurant", async () => {
    const { restaurant } = await seedRestaurant();
    await expect(
      createBranch(restaurant.id, { name: "Main Branch" })
    ).rejects.toBeInstanceOf(BranchNameConflictError);
  });

  it("allows the same branch name across two different restaurants", async () => {
    const { restaurant: restaurantA } = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });

    // "Main Branch" already exists for both from registration -- proves the
    // uniqueness constraint is scoped per-restaurant, not global.
    expect(first(await listBranches(restaurantA.id)).name).toBe("Main Branch");
    expect(first(await listBranches(restaurantB.id)).name).toBe("Main Branch");
  });

  it("updates a branch's name and address", async () => {
    const { restaurant } = await seedRestaurant();
    const existing = first(await listBranches(restaurant.id));
    const updated = await updateBranch(restaurant.id, existing.id, {
      name: "Flagship",
      address: "123 MG Road",
    });
    expect(updated.name).toBe("Flagship");
    expect(updated.address).toBe("123 MG Road");
  });

  it("throws BranchNotFoundError for a branch id from a different restaurant", async () => {
    const { restaurant: restaurantA } = await seedRestaurant();
    const { restaurant: restaurantB } = await registerRestaurantOwner({
      fullName: "Owner B",
      email: "owner-b@tenant-b.test",
      password: "SuperSecret123!",
      restaurantName: "Tenant B Diner",
    });
    const branchB = first(await listBranches(restaurantB.id));

    await expect(
      updateBranch(restaurantA.id, branchB.id, { name: "Hijacked" })
    ).rejects.toBeInstanceOf(BranchNotFoundError);
  });
});
