import { cookies } from "next/headers";
import { eq, and, isNull } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { db } from "@/db/client";
import { sessions, users } from "@/db/schema";
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
} from "@/lib/auth/jwt";
import { hashToken } from "@/lib/auth/tokenHash";
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME, cookieOptions } from "@/lib/auth/cookies";

interface IssueSessionParams {
  userId: string;
  userAgent?: string | null;
  ipAddress?: string | null;
}

/**
 * Creates a new Session row and a matching pair of tokens, and writes both
 * as httpOnly cookies. Called on register and on login.
 */
export async function issueSession({
  userId,
  userAgent,
  ipAddress,
}: IssueSessionParams): Promise<void> {
  const sessionId = createId();
  const refreshToken = await signRefreshToken(userId, sessionId);
  const accessToken = await signAccessToken(userId);

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    refreshTokenHash: hashToken(refreshToken),
    userAgent: userAgent ?? null,
    ipAddress: ipAddress ?? null,
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  const cookieStore = await cookies();
  cookieStore.set(ACCESS_COOKIE_NAME, accessToken, cookieOptions(ACCESS_TOKEN_TTL_SECONDS));
  cookieStore.set(REFRESH_COOKIE_NAME, refreshToken, cookieOptions(REFRESH_TOKEN_TTL_SECONDS));
}

/**
 * Resolves the current user from the access-token cookie. Returns null
 * rather than throwing for any failure mode (missing cookie, expired,
 * bad signature, deactivated account) -- callers decide what "no user"
 * means for their route (redirect to /login, 401 JSON, etc).
 */
export async function getCurrentUser() {
  const token = (await cookies()).get(ACCESS_COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const payload = await verifyAccessToken(token);
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    if (!user || !user.isActive) return null;
    return user;
  } catch {
    return null;
  }
}

/**
 * Rotates a refresh token: verifies it against both the JWT signature AND
 * the stored (hashed) Session row -- the DB check is what makes revocation
 * actually work, since a signature-valid-but-revoked token must still be
 * rejected. Issues a brand new refresh token and invalidates the old one
 * (rotation-on-use), which limits the blast radius of a stolen refresh
 * token to a single use.
 */
export async function rotateSession(params: {
  userAgent?: string | null;
  ipAddress?: string | null;
}): Promise<boolean> {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE_NAME)?.value;
  if (!refreshToken) return false;

  let payload;
  try {
    payload = await verifyRefreshToken(refreshToken);
  } catch {
    return false;
  }

  const tokenHash = hashToken(refreshToken);
  const [session] = await db
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.id, payload.sid),
        eq(sessions.userId, payload.sub),
        eq(sessions.refreshTokenHash, tokenHash),
        isNull(sessions.revokedAt)
      )
    )
    .limit(1);

  if (!session || session.expiresAt.getTime() < Date.now()) {
    return false;
  }

  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user || !user.isActive) return false;

  // Rotate: revoke the used refresh token, issue a fresh session record.
  await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, session.id));

  await issueSession({
    userId: user.id,
    userAgent: params.userAgent,
    ipAddress: params.ipAddress,
  });

  return true;
}

/** Revokes the current session (logout) and clears both cookies. */
export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const refreshToken = cookieStore.get(REFRESH_COOKIE_NAME)?.value;

  if (refreshToken) {
    try {
      const payload = await verifyRefreshToken(refreshToken);
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.id, payload.sid), isNull(sessions.revokedAt)));
    } catch {
      // Token already invalid/expired -- nothing to revoke, still clear cookies below.
    }
  }

  cookieStore.set(ACCESS_COOKIE_NAME, "", { ...cookieOptions(0), maxAge: 0 });
  cookieStore.set(REFRESH_COOKIE_NAME, "", { ...cookieOptions(0), maxAge: 0 });
}
