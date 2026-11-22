import { requireTenantContext } from "@/lib/auth/requireContext";
import { FLOOR_ROLES } from "@/lib/tenant/roles";
import { createTableSchema } from "@/lib/validation/tables";
import {
  listTables,
  createTable,
  TableNameConflictError,
  BranchNotInRestaurantError,
  type TableWithToken,
} from "@/lib/tables/service";
import { buildOrderingUrl } from "@/lib/tables/tokens";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

function serializeTable(entry: TableWithToken, restaurantSlug: string) {
  const orderingUrl = entry.activeToken
    ? buildOrderingUrl(restaurantSlug, entry.activeToken.token)
    : null;
  return {
    ...entry.table,
    orderingUrl,
  };
}

export async function GET(request: Request) {
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  const branchId = new URL(request.url).searchParams.get("branchId") ?? undefined;
  const rows = await listTables(guard.context.restaurant.id, branchId);

  return apiSuccess({
    tables: rows.map((r) => serializeTable(r, guard.context.restaurant.slug)),
  });
}

export async function POST(request: Request) {
  const guard = await requireTenantContext(FLOOR_ROLES);
  if (!guard.ok) return guard.response;

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createTableSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const result = await createTable(guard.context.restaurant.id, parsed.data);

    await recordAuditEvent({
      action: "table.create",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      entityType: "Table",
      entityId: result.table.id,
      ipAddress: getClientIp(request),
    });

    return apiSuccess({ table: serializeTable(result, guard.context.restaurant.slug) }, 201);
  } catch (err) {
    if (err instanceof BranchNotInRestaurantError) return apiError(400, err.message);
    if (err instanceof TableNameConflictError) {
      return apiError(409, err.message, "TABLE_NAME_CONFLICT");
    }
    console.error("Table creation failed:", err);
    return apiError(500, "Something went wrong while creating the table");
  }
}
