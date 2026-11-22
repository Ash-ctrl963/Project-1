import { registerSchema } from "@/lib/validation/auth";
import { registerRestaurantOwner, EmailAlreadyRegisteredError } from "@/lib/auth/registerOwner";
import { issueSession } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function POST(request: Request) {
  const ip = getClientIp(request) ?? "unknown";
  const rate = checkRateLimit(`register:${ip}`, { limit: 5, windowSeconds: 60 * 15 });
  if (!rate.allowed) {
    return apiError(429, "Too many registration attempts. Please try again later.");
  }

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const { user, restaurant, branch } = await registerRestaurantOwner(parsed.data);

    await issueSession({
      userId: user.id,
      userAgent: request.headers.get("user-agent"),
      ipAddress: ip,
    });

    await recordAuditEvent({
      action: "auth.register",
      actorUserId: user.id,
      restaurantId: restaurant.id,
      entityType: "Restaurant",
      entityId: restaurant.id,
      ipAddress: ip,
    });

    return apiSuccess(
      {
        user: { id: user.id, email: user.email, fullName: user.fullName },
        restaurant: { id: restaurant.id, slug: restaurant.slug, name: restaurant.name },
        branch: { id: branch.id, name: branch.name },
      },
      201
    );
  } catch (err) {
    if (err instanceof EmailAlreadyRegisteredError) {
      // Same 409 regardless of *why* -- do not reveal which field collided
      // beyond what the user themselves supplied.
      return apiError(409, err.message, "EMAIL_ALREADY_REGISTERED");
    }
    console.error("Registration failed:", err);
    return apiError(500, "Something went wrong while creating your account");
  }
}
