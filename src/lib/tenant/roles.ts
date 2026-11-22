import type { Role } from "@/db/schema";

export class InsufficientRoleError extends Error {
  constructor(public readonly requiredAnyOf: Role[]) {
    super(`This action requires one of: ${requiredAnyOf.join(", ")}`);
    this.name = "InsufficientRoleError";
  }
}

/**
 * Throws if `role` isn't one of `allowed`. Kept as a single explicit check
 * (rather than baking role logic into each service function) so every
 * route's authorization requirement is visible at the call site and the
 * requirement can be unit-tested against a Membership row directly,
 * without needing a real invite flow to produce that role.
 */
export function requireRole(role: Role, allowed: Role[]): void {
  if (!allowed.includes(role)) {
    throw new InsufficientRoleError(allowed);
  }
}

// Role groupings used across Phase 2+ routes, named for what they mean
// rather than re-listing roles at every call site.
export const MANAGEMENT_ROLES: Role[] = ["RESTAURANT_OWNER", "MANAGER"];
export const FLOOR_ROLES: Role[] = ["RESTAURANT_OWNER", "MANAGER", "RECEPTION"];
