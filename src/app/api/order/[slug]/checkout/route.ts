import { placeOrderSchema } from "@/lib/validation/orders";
import {
  placeOrder,
  CouponUsageLimitReachedError,
  EmptyOrderError,
} from "@/lib/orders/service";
import {
  MenuItemUnavailableError,
  VariantRequiredError,
  InvalidSelectionError,
} from "@/lib/guest/cart";
import { InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ slug: string }>;
}

/**
 * Public, unauthenticated: turns a guest's cart into a real order.
 *
 * Like the cart endpoint it extends, the request body carries only ids and
 * quantities -- every price, tax figure and discount is recomputed
 * server-side inside placeOrder(). The response deliberately returns the
 * tracking token: it's the guest's only credential for following their own
 * order afterwards, and this is the one moment it's ever disclosed.
 */
export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const ip = getClientIp(request) ?? "unknown";
  // Ordering is unauthenticated, so this is the main brake on someone
  // scripting junk orders against a real restaurant's kitchen display.
  const rate = checkRateLimit(`checkout:${ip}`, { limit: 10, windowSeconds: 60 });
  if (!rate.allowed) {
    return apiError(429, "Too many orders placed from here. Please wait a moment.");
  }

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = placeOrderSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const order = await placeOrder(params.slug, parsed.data);
    return apiSuccess({ order }, 201);
  } catch (err) {
    if (err instanceof InvalidOrderingLinkError) return apiError(404, err.message);
    if (err instanceof EmptyOrderError) return apiError(422, err.message);
    if (err instanceof MenuItemUnavailableError) return apiError(409, err.message);
    if (err instanceof VariantRequiredError) return apiError(422, err.message);
    if (err instanceof InvalidSelectionError) return apiError(422, err.message);
    if (err instanceof CouponUsageLimitReachedError) {
      return apiError(409, err.message, "COUPON_USAGE_LIMIT_REACHED");
    }
    console.error("Order placement failed:", err);
    return apiError(500, "Something went wrong while placing your order");
  }
}
