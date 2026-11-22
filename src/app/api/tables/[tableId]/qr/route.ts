import { requireTenantContext } from "@/lib/auth/requireContext";
import { getTableById, TableNotFoundError } from "@/lib/tables/service";
import { buildOrderingUrl } from "@/lib/tables/tokens";
import { generateQrCodeDataUrl } from "@/lib/tables/qr";
import { apiError, apiSuccess } from "@/lib/http";

export async function GET(
  _request: Request,
  { params: paramsPromise }: { params: Promise<{ tableId: string }> }
) {
  const params = await paramsPromise;
  const guard = await requireTenantContext();
  if (!guard.ok) return guard.response;

  try {
    const result = await getTableById(guard.context.restaurant.id, params.tableId);
    if (!result.activeToken) {
      return apiError(409, "This table has no active ordering link");
    }

    const orderingUrl = buildOrderingUrl(guard.context.restaurant.slug, result.activeToken.token);
    const dataUrl = await generateQrCodeDataUrl(orderingUrl);

    return apiSuccess({ orderingUrl, dataUrl });
  } catch (err) {
    if (err instanceof TableNotFoundError) return apiError(404, err.message);
    console.error("QR generation failed:", err);
    return apiError(500, "Something went wrong while generating the QR code");
  }
}
