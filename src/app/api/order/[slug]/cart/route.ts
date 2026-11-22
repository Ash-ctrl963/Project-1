import { priceCartSchema } from "@/lib/validation/guest";
import {
  priceCart,
  MenuItemUnavailableError,
  VariantRequiredError,
  InvalidSelectionError,
} from "@/lib/guest/cart";
import { InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { apiError, apiValidationError, apiSuccess, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ slug: string }>;
}

/**
 * Public, unauthenticated: recomputes an accurate cart total for the guest
 * ordering surface. Every price and the coupon discount are derived
 * server-side from the live menu and coupon data -- nothing here trusts a
 * client-sent price (see the header comment on src/lib/guest/cart.ts). This
 * does not create or persist an order; that arrives in Phase 5.
 */
export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = priceCartSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const priced = await priceCart(params.slug, parsed.data);
    return apiSuccess(priced);
  } catch (err) {
    if (err instanceof InvalidOrderingLinkError) return apiError(404, err.message);
    if (err instanceof MenuItemUnavailableError) return apiError(409, err.message);
    if (err instanceof VariantRequiredError) return apiError(422, err.message);
    if (err instanceof InvalidSelectionError) return apiError(422, err.message);
    console.error("Cart pricing failed:", err);
    return apiError(500, "Something went wrong while pricing your cart");
  }
}
