import { createTrackedStaffRequestSchema } from "@/lib/validation/staffRequests";
import { trackingTokenSchema } from "@/lib/validation/orders";
import { createStaffRequestFromTrackingToken } from "@/lib/staffRequests/service";
import { OrderNotFoundError } from "@/lib/orders/service";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ trackingToken: string }>;
}

/** Public: a guest following their order asks for staff or the bill. */
export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const ip = getClientIp(request) ?? "unknown";
  const rate = checkRateLimit(`staff-request:${ip}`, { limit: 10, windowSeconds: 60 });
  if (!rate.allowed) return apiError(429, "Too many requests. Please wait a moment.");

  const token = trackingTokenSchema.safeParse(params.trackingToken);
  if (!token.success) return apiError(404, "Order not found");

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createTrackedStaffRequestSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const created = await createStaffRequestFromTrackingToken(
      token.data,
      parsed.data.type,
      parsed.data.note
    );
    return apiSuccess({ request: { id: created.id, type: created.type, status: created.status } }, 201);
  } catch (err) {
    if (err instanceof OrderNotFoundError) return apiError(404, "Order not found");
    console.error("Tracked staff request failed:", err);
    return apiError(500, "Something went wrong while sending your request");
  }
}
