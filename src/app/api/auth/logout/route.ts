import { getCurrentUser, revokeCurrentSession } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiSuccess, getClientIp } from "@/lib/http";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  await revokeCurrentSession();

  if (user) {
    await recordAuditEvent({
      action: "auth.logout",
      actorUserId: user.id,
      ipAddress: getClientIp(request),
    });
  }

  return apiSuccess({ loggedOut: true });
}
