import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getCustomerDetail, CustomerNotFoundError } from "@/lib/customers/service";
import { apiError, apiSuccess } from "@/lib/http";

export async function GET(_request: Request, { params: paramsPromise }: { params: Promise<{ customerId: string }> }) {
  const params = await paramsPromise;
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;
  try {
    return apiSuccess(await getCustomerDetail(guard.context.restaurant.id, params.customerId));
  } catch (err) {
    if (err instanceof CustomerNotFoundError) return apiError(404, err.message);
    throw err;
  }
}
