import { describe, it, expect } from "vitest";
import {
  signAccessToken,
  verifyAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "@/lib/auth/jwt";

describe("access tokens", () => {
  it("round-trips the subject", async () => {
    const token = await signAccessToken("user_123");
    const payload = await verifyAccessToken(token);
    expect(payload.sub).toBe("user_123");
  });

  it("carries no role or tenant claims", async () => {
    const token = await signAccessToken("user_123");
    const payload = await verifyAccessToken(token);
    // Deliberate: role/tenant must always be resolved fresh from the DB
    // (see src/lib/tenant/context.ts), never trusted from the token.
    expect(payload).not.toHaveProperty("role");
    expect(payload).not.toHaveProperty("restaurantId");
  });

  it("rejects a token signed with a different secret", async () => {
    const original = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = "a-completely-different-secret-value";
    const forged = await signAccessToken("user_123");
    process.env.JWT_ACCESS_SECRET = original;

    await expect(verifyAccessToken(forged)).rejects.toThrow();
  });

  it("rejects a malformed token", async () => {
    await expect(verifyAccessToken("not.a.jwt")).rejects.toThrow();
  });
});

describe("refresh tokens", () => {
  it("round-trips subject and session id", async () => {
    const token = await signRefreshToken("user_123", "session_abc");
    const payload = await verifyRefreshToken(token);
    expect(payload.sub).toBe("user_123");
    expect(payload.sid).toBe("session_abc");
  });

  it("access and refresh secrets are independent", async () => {
    const accessToken = await signAccessToken("user_123");
    // A valid access token must not verify as a refresh token, since they
    // are signed with different secrets and refresh verification also
    // requires a session id claim the access token never carries.
    await expect(verifyRefreshToken(accessToken)).rejects.toThrow();
  });
});
