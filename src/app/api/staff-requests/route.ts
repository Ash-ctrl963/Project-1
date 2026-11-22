import { requireTenantContext } from "@/lib/auth/requireContext";
import { listStaffRequests } from "@/lib/staffRequests/service";
import { FLOOR_ROLES, MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { apiSuccess } from "@/lib/http";

// Floor and management see guest requests; kitchen has no use for them.
const READ_ROLES = [...new Set([...FLOOR_ROLES, ...MANAGEMENT_ROLES, "STAFF" as const])];

export async function GET(request: Request) {
  const guard = await requireTenantContext(READ_ROLES);
  if (!guard.ok) return guard.response;

  const includeResolved = new URL(request.url).searchParams.get("includeResolved") === "true";
  const requests = await listStaffRequests(guard.context.restaurant.id, { includeResolved });
  return apiSuccess({ requests });
}
