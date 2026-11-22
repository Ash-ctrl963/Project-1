import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { listCustomers } from "@/lib/customers/service";
import { apiValidationError, apiSuccess } from "@/lib/http";

const querySchema = z.object({
  search: z.string().trim().max(60).optional(),
  sort: z.enum(["recent", "spend", "orders"]).default("recent"),
});

export async function GET(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries())
  );
  if (!parsed.success) return apiValidationError(parsed.error);

  const customers = await listCustomers(guard.context.restaurant.id, parsed.data);
  return apiSuccess({ customers });
}
