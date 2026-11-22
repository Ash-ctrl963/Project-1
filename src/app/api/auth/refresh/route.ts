import { rotateSession } from "@/lib/auth/session";
import { apiError, apiSuccess, getClientIp } from "@/lib/http";

export async function POST(request: Request) {
  const rotated = await rotateSession({
    userAgent: request.headers.get("user-agent"),
    ipAddress: getClientIp(request),
  });

  if (!rotated) {
    return apiError(401, "Session expired or invalid, please log in again");
  }

  return apiSuccess({ refreshed: true });
}
