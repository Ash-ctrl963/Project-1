import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { createBranchSchema } from "@/lib/validation/branches";
import { listBranches, createBranch, BranchNameConflictError } from "@/lib/branches/service";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function GET() {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const branches = await listBranches(guard.context.restaurant.id);
  return apiSuccess({ branches });
}

export async function POST(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createBranchSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const branch = await createBranch(guard.context.restaurant.id, parsed.data);

    await recordAuditEvent({
      action: "branch.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Branch",
      entityId: branch.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ branch }, 201);
  } catch (err) {
    if (err instanceof BranchNameConflictError) {
      return apiError(409, err.message, "BRANCH_NAME_CONFLICT");
    }
    console.error("Branch creation failed:", err);
    return apiError(500, "Something went wrong while creating the branch");
  }
}
