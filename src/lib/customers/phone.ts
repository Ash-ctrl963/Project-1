/**
 * Normalises a guest-typed phone number so "+91 98765-43210" and
 * "+919876543210" identify the same customer. Keeps digits and a single
 * leading "+". Returns null when there aren't enough digits to be a real
 * number (guests may type junk; that must not create junk customers).
 *
 * Mirrored in SQL by drizzle/0016's backfill -- change both together.
 */
export function normalisePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const plus = /^\s*\+/.test(raw) ? "+" : "";
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return plus + digits;
}
