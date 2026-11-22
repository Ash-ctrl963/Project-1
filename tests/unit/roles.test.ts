import { describe, it, expect } from "vitest";
import { requireRole, InsufficientRoleError, MANAGEMENT_ROLES, FLOOR_ROLES } from "@/lib/tenant/roles";

describe("requireRole", () => {
  it("allows a role in the allowed list", () => {
    expect(() => requireRole("RESTAURANT_OWNER", MANAGEMENT_ROLES)).not.toThrow();
    expect(() => requireRole("RECEPTION", FLOOR_ROLES)).not.toThrow();
  });

  it("throws InsufficientRoleError for a role outside the allowed list", () => {
    expect(() => requireRole("KITCHEN", MANAGEMENT_ROLES)).toThrow(InsufficientRoleError);
    expect(() => requireRole("STAFF", FLOOR_ROLES)).toThrow(InsufficientRoleError);
  });

  it("FLOOR_ROLES is a superset of MANAGEMENT_ROLES", () => {
    for (const role of MANAGEMENT_ROLES) {
      expect(FLOOR_ROLES).toContain(role);
    }
  });
});
