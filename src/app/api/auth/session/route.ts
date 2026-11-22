import { getCurrentUser } from "@/lib/auth/session";
import { listMembershipsForUser } from "@/lib/tenant/context";
import { apiError, apiSuccess } from "@/lib/http";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "Not authenticated");

  const memberships = await listMembershipsForUser(user.id);

  return apiSuccess({
    user: { id: user.id, email: user.email, fullName: user.fullName },
    memberships: memberships.map((m) => ({
      role: m.membership.role,
      branchId: m.membership.branchId,
      restaurant: { id: m.restaurant.id, slug: m.restaurant.slug, name: m.restaurant.name },
    })),
  });
}
