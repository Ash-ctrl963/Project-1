import { loginSchema } from "@/lib/validation/auth";
import {
  authenticateUser,
  InvalidCredentialsError,
  AccountInactiveError,
} from "@/lib/auth/authenticate";
import { issueSession } from "@/lib/auth/session";
import { listMembershipsForUser } from "@/lib/tenant/context";
import { recordAuditEvent } from "@/lib/audit/log";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function POST(request: Request) {
  const ip = getClientIp(request) ?? "unknown";

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  // Three independent buckets, because each blocks a different attack:
  //  - email+ip: a single client guessing one account (tight)
  //  - email alone: a distributed guess at one account from many IPs
  //    (looser, so a victim can't be locked out trivially)
  //  - ip alone: one client spraying many different accounts
  const window = 60 * 15;
  const checks = [
    checkRateLimit(`login:${parsed.data.email}:${ip}`, { limit: 10, windowSeconds: window }),
    checkRateLimit(`login-email:${parsed.data.email}`, { limit: 30, windowSeconds: window }),
    checkRateLimit(`login-ip:${ip}`, { limit: 40, windowSeconds: window }),
  ];
  if (checks.some((c) => !c.allowed)) {
    return apiError(429, "Too many login attempts. Please try again later.");
  }

  try {
    const user = await authenticateUser(parsed.data);

    await issueSession({
      userId: user.id,
      userAgent: request.headers.get("user-agent"),
      ipAddress: ip,
    });

    const memberships = await listMembershipsForUser(user.id);

    await recordAuditEvent({
      action: "auth.login",
      actorUserId: user.id,
      restaurantId: memberships[0]?.restaurant.id ?? null,
      ipAddress: ip,
    });

    return apiSuccess({
      user: { id: user.id, email: user.email, fullName: user.fullName },
      memberships: memberships.map((m) => ({
        role: m.membership.role,
        restaurant: { id: m.restaurant.id, slug: m.restaurant.slug, name: m.restaurant.name },
      })),
    });
  } catch (err) {
    if (err instanceof InvalidCredentialsError) {
      await recordAuditEvent({
        action: "auth.login_failed",
        metadata: { email: parsed.data.email, reason: "invalid_credentials" },
        ipAddress: ip,
      });
      return apiError(401, err.message, "INVALID_CREDENTIALS");
    }
    if (err instanceof AccountInactiveError) {
      await recordAuditEvent({
        action: "auth.login_failed",
        metadata: { email: parsed.data.email, reason: "account_inactive" },
        ipAddress: ip,
      });
      return apiError(403, err.message, "ACCOUNT_INACTIVE");
    }
    console.error("Login failed:", err);
    return apiError(500, "Something went wrong while signing you in");
  }
}
