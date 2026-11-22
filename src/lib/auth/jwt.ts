import { SignJWT, jwtVerify, type JWTPayload } from "jose";

const MIN_PRODUCTION_SECRET_LENGTH = 32;
const PLACEHOLDER = /replace-with|changeme|change-me|secret$|^password/i;

/**
 * Refuses to run in production with a signing secret that is missing, short,
 * still the .env.example placeholder, or the same for access and refresh
 * (which would let a stolen refresh token be replayed as an access token's
 * key). Outside production only presence is required, so dev and tests stay
 * easy. Exported for testing.
 */
export function assertSecretsAcceptable(env: NodeJS.ProcessEnv = process.env): void {
  const access = env.JWT_ACCESS_SECRET;
  const refresh = env.JWT_REFRESH_SECRET;
  if (!access || !refresh) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must both be set");
  }
  if (env.NODE_ENV !== "production") return;
  for (const [label, value] of [["JWT_ACCESS_SECRET", access], ["JWT_REFRESH_SECRET", refresh]] as const) {
    if (value.length < MIN_PRODUCTION_SECRET_LENGTH) {
      throw new Error(`${label} must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`);
    }
    if (PLACEHOLDER.test(value)) {
      throw new Error(`${label} still looks like a placeholder; generate a random one (openssl rand -base64 48)`);
    }
  }
  if (access === refresh) {
    throw new Error("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different");
  }
}

function getSecret(name: "access" | "refresh"): Uint8Array {
  assertSecretsAcceptable();
  const value =
    name === "access"
      ? process.env.JWT_ACCESS_SECRET
      : process.env.JWT_REFRESH_SECRET;
  return new TextEncoder().encode(value as string);
}

const ACCESS_TTL = Number(process.env.JWT_ACCESS_TTL_SECONDS ?? 900);
const REFRESH_TTL = Number(process.env.JWT_REFRESH_TTL_SECONDS ?? 1_209_600);

export interface AccessTokenPayload extends JWTPayload {
  sub: string; // userId
}

export interface RefreshTokenPayload extends JWTPayload {
  sub: string; // userId
  sid: string; // session id (matches Session.id in the database)
}

/**
 * Deliberately minimal claims: the access token only asserts *who* the
 * caller is. Role and tenant membership are resolved fresh from the
 * database on every request (see src/lib/tenant/context.ts) rather than
 * trusted from the token, so a revoked membership or deactivated account
 * takes effect immediately instead of waiting out the token's TTL.
 */
export async function signAccessToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL}s`)
    .sign(getSecret("access"));
}

export async function verifyAccessToken(
  token: string
): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, getSecret("access"));
  if (typeof payload.sub !== "string") {
    throw new Error("Access token missing subject");
  }
  return payload as AccessTokenPayload;
}

export async function signRefreshToken(
  userId: string,
  sessionId: string
): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${REFRESH_TTL}s`)
    .sign(getSecret("refresh"));
}

export async function verifyRefreshToken(
  token: string
): Promise<RefreshTokenPayload> {
  const { payload } = await jwtVerify(token, getSecret("refresh"));
  if (typeof payload.sub !== "string" || typeof payload.sid !== "string") {
    throw new Error("Refresh token missing subject or session id");
  }
  return payload as RefreshTokenPayload;
}

export const ACCESS_TOKEN_TTL_SECONDS = ACCESS_TTL;
export const REFRESH_TOKEN_TTL_SECONDS = REFRESH_TTL;
