/**
 * Postgres error detection that survives driver wrapping.
 *
 * Newer drizzle-orm versions wrap driver errors in a DrizzleQueryError whose
 * `.cause` is the original pg error, so `err.code` alone is `undefined` at
 * the top level. Every "was that a unique-violation?" check must walk the
 * cause chain, or a benign duplicate (e.g. a replayed payment webhook)
 * turns into a 500.
 */
export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";

export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION;
}
