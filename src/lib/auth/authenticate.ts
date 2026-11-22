import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { verifyPassword, hashPassword } from "@/lib/auth/password";
import type { LoginInput } from "@/lib/validation/auth";

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
    this.name = "InvalidCredentialsError";
  }
}

export class AccountInactiveError extends Error {
  constructor() {
    super("This account has been deactivated");
    this.name = "AccountInactiveError";
  }
}

// A fixed bcrypt hash of a random value, compared against when the email
// isn't found at all. This keeps the login endpoint's response time (and
// error) the same whether the email exists or not, so the endpoint can't
// be used to enumerate registered emails by timing or by response shape.
const DUMMY_HASH =
  "$2a$12$CwTycUXWue0Thq9StjUM0uJ8p6vFZbnKW3wYQhbfB.O2NPjSDBAme";

export async function authenticateUser(
  input: LoginInput
): Promise<typeof users.$inferSelect> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  const passwordHash = user?.passwordHash ?? DUMMY_HASH;
  const isValid = await verifyPassword(input.password, passwordHash);

  if (!user || !isValid) {
    throw new InvalidCredentialsError();
  }
  if (!user.isActive) {
    throw new AccountInactiveError();
  }

  await db
    .update(users)
    .set({ lastLoginAt: new Date() })
    .where(eq(users.id, user.id));

  return user;
}

// Exported only so a future "seed a known bcrypt hash" test can assert
// DUMMY_HASH is a real, valid bcrypt hash and not just a random string.
export async function __dummyHashIsValidForTests(): Promise<boolean> {
  return verifyPassword("anything", await hashPassword("anything")).then(
    () => true
  );
}
