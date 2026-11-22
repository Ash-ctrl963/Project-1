import { requireTenantContext } from "@/lib/auth/requireContext";
import { updateStaffRequestStatusSchema } from "@/lib/validation/staffRequests";
import {
  updateStaffRequestStatus,
  StaffRequestNotFoundError,
  InvalidStaffRequestTransitionError,
} from "@/lib/staffRequests/service";
import { FLOOR_ROLES, MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { apiError, apiValidationError, apiSuccess, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ requestId: string }>;
}

const HANDLE_ROLES = [...new Set([...FLOOR_ROLES, ...MANAGEMENT_ROLES, "STAFF" as const])];

export async function PATCH(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(HANDLE_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = updateStaffRequestStatusSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const updated = await updateStaffRequestStatus(
      guard.context.restaurant.id,
      params.requestId,
      parsed.data.status,
      guard.context.user.id
    );
    return apiSuccess({ request: updated });
  } catch (err) {
    if (err instanceof StaffRequestNotFoundError) return apiError(404, err.message);
    if (err instanceof InvalidStaffRequestTransitionError) {
      return apiError(409, err.message, "INVALID_STATUS_TRANSITION");
    }
    console.error("Staff request update failed:", err);
    return apiError(500, "Something went wrong while updating the request");
  }
}
