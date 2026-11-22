import { eq } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { withRlsContext, db } from "@/db/client";
import { users, restaurants, branches, memberships } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { generateUniqueSlug } from "@/lib/tenant/slug";
import type { RegisterInput } from "@/lib/validation/auth";

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super("An account with this email already exists");
    this.name = "EmailAlreadyRegisteredError";
  }
}

export interface RegisteredOwner {
  user: typeof users.$inferSelect;
  restaurant: typeof restaurants.$inferSelect;
  branch: typeof branches.$inferSelect;
}

/**
 * Self-serve signup path: the registering person becomes the
 * RESTAURANT_OWNER of a brand-new restaurant (with one default branch).
 * There is no self-serve path to join an *existing* restaurant -- that
 * requires an invite from an existing owner/manager (a later phase) so
 * that tenant membership is always granted by someone who already has it,
 * never claimed unilaterally.
 */
export async function registerRestaurantOwner(
  input: RegisterInput
): Promise<RegisteredOwner> {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);
  if (existing) {
    throw new EmailAlreadyRegisteredError();
  }

  const passwordHash = await hashPassword(input.password);
  const slug = await generateUniqueSlug(input.restaurantName);

  // A brand-new restaurant has no membership yet to scope a tenant context
  // to, so this transaction runs with an explicit RLS bypass -- the one
  // legitimate case of "creating the tenant boundary itself." Everything
  // this function writes is server-generated (new ids, the caller's own
  // input), never a client-supplied cross-tenant reference.
  return withRlsContext({ bypassRls: true }, async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        id: createId(),
        email: input.email,
        passwordHash,
        fullName: input.fullName,
      })
      .returning();
    if (!user) throw new Error("Failed to create user");

    const [restaurant] = await tx
      .insert(restaurants)
      .values({
        id: createId(),
        slug,
        name: input.restaurantName,
      })
      .returning();
    if (!restaurant) throw new Error("Failed to create restaurant");

    const [branch] = await tx
      .insert(branches)
      .values({
        id: createId(),
        restaurantId: restaurant.id,
        name: "Main Branch",
      })
      .returning();
    if (!branch) throw new Error("Failed to create branch");

    await tx.insert(memberships).values({
      id: createId(),
      userId: user.id,
      restaurantId: restaurant.id,
      branchId: null, // owner gets restaurant-wide access, not one branch
      role: "RESTAURANT_OWNER",
    });

    return { user, restaurant, branch };
  });
}
