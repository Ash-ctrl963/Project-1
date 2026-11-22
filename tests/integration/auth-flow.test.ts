import { describe, it, expect, beforeEach } from "vitest";
import { resetDatabase } from "../helpers/db";
import {
  registerRestaurantOwner,
  EmailAlreadyRegisteredError,
} from "@/lib/auth/registerOwner";
import {
  authenticateUser,
  InvalidCredentialsError,
  AccountInactiveError,
} from "@/lib/auth/authenticate";
import { db, withRlsContext } from "@/db/client";
import { users, memberships } from "@/db/schema";
import { eq } from "drizzle-orm";

const VALID_INPUT = {
  fullName: "Asha Rao",
  email: "asha@bistro-one.test",
  password: "SuperSecret123!",
  restaurantName: "Bistro One",
};

describe("registerRestaurantOwner", () => {
  beforeEach(resetDatabase);

  it("creates a user, restaurant, branch, and an OWNER membership", async () => {
    const { user, restaurant, branch } = await registerRestaurantOwner(VALID_INPUT);

    expect(user.email).toBe(VALID_INPUT.email);
    expect(user.passwordHash).not.toBe(VALID_INPUT.password); // never store plaintext
    expect(restaurant.slug).toBe("bistro-one");
    expect(branch.name).toBe("Main Branch");

    // Reading a tenant-owned table requires the RLS context, same as any
    // real request would provide -- see tests/integration/tenant-isolation
    // for what happens when that context is missing or wrong.
    const [membership] = await withRlsContext(
      { restaurantId: restaurant.id },
      (tx) => tx.select().from(memberships).where(eq(memberships.userId, user.id))
    );
    expect(membership).toBeDefined();
    expect(membership!.role).toBe("RESTAURANT_OWNER");
    expect(membership!.restaurantId).toBe(restaurant.id);
    // Owner gets restaurant-wide access, not scoped to one branch.
    expect(membership!.branchId).toBeNull();
  });

  it("rejects a second registration with the same email", async () => {
    await registerRestaurantOwner(VALID_INPUT);
    await expect(registerRestaurantOwner(VALID_INPUT)).rejects.toBeInstanceOf(
      EmailAlreadyRegisteredError
    );
  });

  it("generates a distinct slug when the restaurant name collides", async () => {
    await registerRestaurantOwner(VALID_INPUT);
    const { restaurant } = await registerRestaurantOwner({
      ...VALID_INPUT,
      email: "second-owner@bistro-one.test",
    });
    expect(restaurant.slug).not.toBe("bistro-one");
    expect(restaurant.slug.startsWith("bistro-one-")).toBe(true);
  });
});

describe("authenticateUser", () => {
  beforeEach(resetDatabase);

  it("authenticates with correct credentials and records lastLoginAt", async () => {
    await registerRestaurantOwner(VALID_INPUT);

    const user = await authenticateUser({
      email: VALID_INPUT.email,
      password: VALID_INPUT.password,
    });
    expect(user.email).toBe(VALID_INPUT.email);

    const [reloaded] = await db.select().from(users).where(eq(users.id, user.id));
    expect(reloaded).toBeDefined();
    expect(reloaded!.lastLoginAt).not.toBeNull();
  });

  it("rejects an incorrect password", async () => {
    await registerRestaurantOwner(VALID_INPUT);
    await expect(
      authenticateUser({ email: VALID_INPUT.email, password: "wrong-password" })
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it("rejects an email that was never registered, with the same error as a wrong password", async () => {
    // Same error type/message as the wrong-password case above -- this is
    // what prevents the login endpoint from being used to enumerate
    // registered emails.
    await expect(
      authenticateUser({ email: "nobody@nowhere.test", password: "whatever123" })
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it("rejects a deactivated account", async () => {
    const { user } = await registerRestaurantOwner(VALID_INPUT);
    await db.update(users).set({ isActive: false }).where(eq(users.id, user.id));

    await expect(
      authenticateUser({ email: VALID_INPUT.email, password: VALID_INPUT.password })
    ).rejects.toBeInstanceOf(AccountInactiveError);
  });
});
