import { NextResponse } from "next/server";
import type { ZodError } from "zod";

export function apiError(status: number, message: string, code?: string) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export function apiValidationError(error: ZodError) {
  return NextResponse.json(
    {
      error: {
        message: "Invalid request",
        code: "VALIDATION_ERROR",
        issues: error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    },
    { status: 422 }
  );
}

export function apiSuccess<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status });
}

/**
 * Client IP for rate limiting and audit logs.
 *
 * X-Forwarded-For is client-controlled for every entry the client itself
 * sent; only the entries appended by YOUR proxies can be trusted, and those
 * are at the END of the list. `TRUSTED_PROXY_COUNT` (default 1: one reverse
 * proxy / load balancer in front of the app) says how many hops are yours, so
 * we read that far from the right instead of taking the spoofable first
 * entry. Set it to 0 only if the app is exposed directly (then XFF is ignored).
 */
export function getClientIp(request: Request): string | null {
  const hops = Number(process.env.TRUSTED_PROXY_COUNT ?? "1");
  const forwarded = request.headers.get("x-forwarded-for");
  if (hops > 0 && forwarded) {
    const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[Math.max(0, parts.length - hops)] ?? null;
  }
  if (hops > 0) return request.headers.get("x-real-ip");
  return null;
}

/** Largest JSON body any endpoint here legitimately needs (a big cart is ~10 KB). */
export const MAX_JSON_BODY_BYTES = 64 * 1024;

/**
 * Parses a JSON request body, refusing anything over MAX_JSON_BODY_BYTES
 * *before* buffering it all. Returns null for invalid JSON (callers already
 * turn that into a 400) and for oversize bodies (same 400 -- an attacker
 * learns nothing useful, and nothing large is parsed or kept).
 */
export async function readJsonBody(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<unknown | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return null;

  // Chunked uploads can omit or lie about content-length, so count as we read.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}
