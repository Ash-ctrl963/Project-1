import { requireTenantContext } from "@/lib/auth/requireContext";
import { listOrders } from "@/lib/orders/service";
import { orderStatusEnum } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/http";

/**
 * Staff-side live order list. Readable by every role with a membership --
 * KITCHEN and STAFF need to see orders to work them, and the brief scopes
 * those roles by what they can *change*, not what they can see. Which
 * transitions each role may perform is enforced separately by the state
 * machine (src/lib/orders/stateMachine.ts).
 */
export async function GET(request: Request) {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const branchId = url.searchParams.get("branchId") ?? undefined;

  if (statusParam && !orderStatusEnum.enumValues.includes(statusParam as never)) {
    return apiError(400, "Unknown order status filter");
  }

  const orders = await listOrders(guard.context.restaurant.id, {
    status: (statusParam as (typeof orderStatusEnum.enumValues)[number]) ?? undefined,
    branchId,
  });

  return apiSuccess({ orders });
}
