import { describe, it, expect, beforeEach, vi } from "vitest";
import { resetDatabase } from "../helpers/db";
import { createMockCookieStore, type MockCookieStore } from "../helpers/mockCookies";

let mockStore: MockCookieStore;

// src/lib/auth/session.ts calls cookies() from next/headers, which only
// works inside a real Next.js request context. We mock it with a plain
// in-memory jar so the *session logic itself* (token issuance, DB-backed
// revocation, rotation) can be exercised directly and deterministically.
vi.mock("next/headers", () => ({
  cookies: () => mockStore,
}));

const { registerRestaurantOwner } = await import("@/lib/auth/registerOwner");
const {
  issueSession,
  getCurrentUser,
  rotateSession,
  revokeCurrentSession,
} = await import("@/lib/auth/session");
const { db } = await import("@/db/client");
const { sessions } = await import("@/db/schema");
const { eq } = await import("drizzle-orm");
const { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } = await import("@/lib/auth/cookies");

describe("session lifecycle", () => {
  beforeEach(async () => {
    await resetDatabase();
    mockStore = createMockCookieStore();
  });

  it("issueSession sets both cookies and getCurrentUser resolves the user", async () => {
    const { user } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });

    await issueSession({ userId: user.id });

    expect(mockStore.get(ACCESS_COOKIE_NAME)).toBeDefined();
    expect(mockStore.get(REFRESH_COOKIE_NAME)).toBeDefined();

    const resolved = await getCurrentUser();
    expect(resolved?.id).toBe(user.id);
  });

  it("getCurrentUser returns null with no cookie", async () => {
    expect(await getCurrentUser()).toBeNull();
  });

  it("revokeCurrentSession clears cookies and invalidates the DB session", async () => {
    const { user } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    await issueSession({ userId: user.id });

    await revokeCurrentSession();

    expect(mockStore.get(ACCESS_COOKIE_NAME)?.value).toBe("");

    const rows = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(rows.every((s) => s.revokedAt !== null)).toBe(true);
  });

  it("rotateSession fails once the session has been revoked (no resurrecting a stolen token)", async () => {
    const { user } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    await issueSession({ userId: user.id });
    await revokeCurrentSession();

    const rotated = await rotateSession({});
    expect(rotated).toBe(false);
  });

  it("rotateSession succeeds once and invalidates the token it rotated away from", async () => {
    const { user } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    await issueSession({ userId: user.id });
    const usedRefreshToken = mockStore.get(REFRESH_COOKIE_NAME)!.value;

    const rotated = await rotateSession({});
    expect(rotated).toBe(true);

    const newRefreshToken = mockStore.get(REFRESH_COOKIE_NAME)!.value;
    expect(newRefreshToken).not.toBe(usedRefreshToken);

    // Replay the old refresh token by putting it back in the jar --
    // rotation-on-use means it must now be rejected.
    mockStore.set(REFRESH_COOKIE_NAME, usedRefreshToken);
    const replayed = await rotateSession({});
    expect(replayed).toBe(false);
  });

  it("getCurrentUser returns null once the account is deactivated, even with a still-valid token", async () => {
    const { user } = await registerRestaurantOwner({
      fullName: "Asha Rao",
      email: "asha@bistro-one.test",
      password: "SuperSecret123!",
      restaurantName: "Bistro One",
    });
    await issueSession({ userId: user.id });

    const { users } = await import("@/db/schema");
    await db.update(users).set({ isActive: false }).where(eq(users.id, user.id));

    expect(await getCurrentUser()).toBeNull();
  });
});
