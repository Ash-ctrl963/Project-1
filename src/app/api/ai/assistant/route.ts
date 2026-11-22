import { z } from "zod";
import { requireTenantContext } from "@/lib/auth/requireContext";
import { MANAGEMENT_ROLES } from "@/lib/tenant/roles";
import { getRestaurantTimezone } from "@/lib/analytics/service";
import { askAssistant } from "@/lib/ai/assistant";
import { createAnthropicClient, isLlmConfigured } from "@/lib/ai/llm";
import { checkRateLimit } from "@/lib/rateLimit";
import { recordAuditEvent } from "@/lib/audit/log";
import { apiError, apiValidationError, apiSuccess, getClientIp, readJsonBody } from "@/lib/http";

const bodySchema = z.object({ question: z.string().trim().min(2).max(500) });

/**
 * Read-only analytics assistant for owners/managers. The restaurant and role
 * come from the session; the question is the only client input.
 */
export async function POST(request: Request) {
  const guard = await requireTenantContext(MANAGEMENT_ROLES);
  if (!guard.ok) return guard.response;

  // Each question can trigger several queries and a paid model call.
  const rate = checkRateLimit(`ai:${guard.context.user.id}`, { limit: 12, windowSeconds: 60 });
  if (!rate.allowed) return apiError(429, "Too many questions. Please wait a moment.");

  const body = await readJsonBody(request);
  if (body === null) return apiError(400, "Request body must be valid JSON");
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return apiValidationError(parsed.error);

  try {
    const timezone = await getRestaurantTimezone(guard.context.restaurant.id);
    const result = await askAssistant(
      {
        restaurantId: guard.context.restaurant.id,
        timezone,
        role: guard.context.membership.role,
        userId: guard.context.user.id,
      },
      parsed.data.question,
      { llm: isLlmConfigured() ? createAnthropicClient() : null }
    );

    // Audit which data was consulted, not the question text or the answer.
    await recordAuditEvent({
      action: "ai.assistant_query",
      actorUserId: guard.context.user.id,
      restaurantId: guard.context.restaurant.id,
      metadata: { mode: result.mode, tools: result.toolsUsed },
      ipAddress: getClientIp(request),
    });

    return apiSuccess(result);
  } catch (err) {
    console.error("Assistant failed:", err);
    return apiError(500, "Something went wrong while answering that");
  }
}
