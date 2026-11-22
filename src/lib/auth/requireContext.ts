import { getCurrentUser } from "@/lib/auth/session";
import { getTenantContext, TenantAccessDeniedError, type TenantContext } from "@/lib/tenant/context";
import { requireRole, InsufficientRoleError } from "@/lib/tenant/roles";
import type { Role } from "@/db/schema";
import { apiError } from "@/lib/http";

export type RouteGuardResult =
  | { ok: true; context: TenantContext }
  | { ok: false; response: Response };

/**
 * The one place every tenant-scoped API route starts from: who is the
 * caller, do they have a membership in *a* restaurant, and (optionally) is
 * their role one of the ones this action requires. Returns a ready-to-return
 * Response on any failure so route handlers stay a single early-return.
 */
export async function requireTenantContext(
  allowedRoles?: Role[]
): Promise<RouteGuardResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, response: apiError(401, "Not authenticated") };
  }

  let context: TenantContext | null;
  try {
    context = await getTenantContext(user.id);
  } catch (err) {
    if (err instanceof TenantAccessDeniedError) {
      return { ok: false, response: apiError(403, err.message) };
    }
    throw err;
  }

  if (!context) {
    return { ok: false, response: apiError(404, "No restaurant found for this account") };
  }

  if (allowedRoles) {
    try {
      requireRole(context.membership.role, allowedRoles);
    } catch (err) {
      if (err instanceof InsufficientRoleError) {
        return { ok: false, response: apiError(403, err.message) };
      }
      throw err;
    }
  }

  return { ok: true, context };
}
