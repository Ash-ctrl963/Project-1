import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * Minimum password policy enforced at the validation layer (zod) as well —
 * this is kept here so both server actions and API routes share one rule.
 */
export const PASSWORD_MIN_LENGTH = 10;
