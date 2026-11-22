import { createStaffRequestSchema } from "@/lib/validation/staffRequests";
import { createStaffRequest } from "@/lib/staffRequests/service";
import { InvalidOrderingLinkError } from "@/lib/guest/resolve";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

interface Params {
  params: Promise<{ slug: string }>;
}

/**
 * Public, unauthenticated: a guest at a table asks for help or the bill.
 * The table token in the body is the credential, resolved exactly as the
 * menu and checkout endpoints resolve it.
 */
export async function POST(request: Request, { params: paramsPromise }: Params) {
  const params = await paramsPromise;
  const ip = getClientIp(request) ?? "unknown";
  const rate = checkRateLimit(`staff-request:${ip}`, { limit: 10, windowSeconds: 60 });
  if (!rate.allowed) return apiError(429, "Too many requests. Please wait a moment.");

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");

  const parsed = createStaffRequestSchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const created = await createStaffRequest(params.slug, parsed.data);
    return apiSuccess({ request: { id: created.id, type: created.type, status: created.status } }, 201);
  } catch (err) {
    if (err instanceof InvalidOrderingLinkError) return apiError(404, err.message);
    console.error("Staff request creation failed:", err);
    return apiError(500, "Something went wrong while sending your request");
  }
}
