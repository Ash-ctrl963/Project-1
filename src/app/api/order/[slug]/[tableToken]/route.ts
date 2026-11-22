import { resolveTableByToken, InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { markTableOrderingIfIdle } from "@/lib/tables/service";
import { apiError, apiSuccess } from "@/lib/http";

interface Params {
  params: Promise<{ slug: string; tableToken: string }>;
}

/**
 * Public, unauthenticated: the first request the guest ordering page makes,
 * turning a scanned QR/NFC URL into the restaurant/branch/table it points
 * at. See src/lib/guest/resolve.ts for the RLS carve-out this relies on.
 */
export async function GET(_request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  try {
    const { restaurant, branch, table } = await resolveTableByToken(
      params.slug,
      params.tableToken
    );

    // Best-effort: a failure to flag the table must never break the page.
    markTableOrderingIfIdle(restaurant.id, table.id, table.status).catch((err) =>
      console.error("Failed to mark table ORDERING:", err)
    );

    return apiSuccess({
      restaurant: { id: restaurant.id, name: restaurant.name, slug: restaurant.slug },
      branch: { id: branch.id, name: branch.name },
      table: { id: table.id, name: table.name, status: table.status },
    });
  } catch (err) {
    if (err instanceof InvalidOrderingLinkError) return apiError(404, err.message);
    console.error("Table resolution failed:", err);
    return apiError(500, "Something went wrong while loading this table");
  }
}
