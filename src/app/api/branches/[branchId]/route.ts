import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { updateBranchSchema } from "@/lib/validation/branches";
import {
  updateBranch,
  BranchNameConflictError,
  BranchNotFoundError,
} from "@/lib/branches/service";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

export async function PATCH(
  request: Request,
  { params: paramsPromise }: { params: Promise<{ branchId: string }> }
) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateBranchSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const branch = await updateBranch(
      guard.context.restaurant.id,
      params.branchId,
      parsed.data
    );

    await recordAuditEvent({
      action: "branch.update",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Branch",
      entityId: branch.id,
      metadata: parsed.data,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ branch });
  } catch (err) {
    if (err instanceof BranchNotFoundError) return apiError(404, err.message);
    if (err instanceof BranchNameConflictError) {
      return apiError(409, err.message, "BRANCH_NAME_CONFLICT");
    }
    console.error("Branch update failed:", err);
    return apiError(500, "Something went wrong while updating the branch");
  }
}
