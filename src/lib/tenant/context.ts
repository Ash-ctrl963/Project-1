import { eq, and } from "drizzle-orm";
import { db, withRlsContext } from "@/db/client";
import { memberships, restaurants, branches, users } from "@/db/schema";

export class TenantAccessDeniedError extends Error {
  constructor(message = "You do not have access to this restaurant") {
    super(message);
    this.name = "TenantAccessDeniedError";
  }
}

export interface TenantContext {
  user: typeof users.$inferSelect;
  restaurant: typeof restaurants.$inferSelect;
  membership: typeof memberships.$inferSelect;
}

/**
 * Every restaurant a user has a membership in, most recently created first.
 * Used to populate a "switch restaurant" control once a user belongs to
 * more than one tenant (e.g. a consultant); Phase 1's own UI only ever
 * creates a single membership per new user, but the data model and this
 * resolver already support more.
 */
export async function listMembershipsForUser(userId: string) {
  return withRlsContext({ userId }, (tx) =>
    tx
      .select({
        membership: memberships,
        restaurant: restaurants,
      })
      .from(memberships)
      .innerJoin(restaurants, eq(memberships.restaurantId, restaurants.id))
      .where(eq(memberships.userId, userId))
  );
}

/**
 * Resolves and authorizes tenant access in one step. `restaurantId` must
 * only ever come from something the server itself derived (a cookie set at
 * login, a path segment already validated) -- never trust it echoed back
 * from a client-editable field without this check, since this check IS the
 * authorization boundary.
 *
 * Throws TenantAccessDeniedError if the user has no active membership for
 * that restaurant, or if the user/restaurant is inactive. Returns null if
 * no restaurantId is given and the user has no memberships at all yet.
 */
export async function getTenantContext(
  userId: string,
  restaurantId?: string
): Promise<TenantContext | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || !user.isActive) {
    throw new TenantAccessDeniedError("Account is not active");
  }

  const rows = restaurantId
    ? await withRlsContext({ userId, restaurantId }, (tx) =>
        tx
          .select({ membership: memberships, restaurant: restaurants })
          .from(memberships)
          .innerJoin(restaurants, eq(memberships.restaurantId, restaurants.id))
          .where(
            and(eq(memberships.userId, userId), eq(memberships.restaurantId, restaurantId))
          )
          .limit(1)
      )
    : await withRlsContext({ userId }, (tx) =>
        tx
          .select({ membership: memberships, restaurant: restaurants })
          .from(memberships)
          .innerJoin(restaurants, eq(memberships.restaurantId, restaurants.id))
          .where(eq(memberships.userId, userId))
          .limit(1)
      );

  const row = rows[0];
  if (!row) {
    if (restaurantId) {
      throw new TenantAccessDeniedError();
    }
    return null;
  }

  if (!row.restaurant.isActive) {
    throw new TenantAccessDeniedError("Restaurant is not active");
  }

  return { user, restaurant: row.restaurant, membership: row.membership };
}

export async function getBranchesForRestaurant(restaurantId: string) {
  return withRlsContext({ restaurantId }, (tx) =>
    tx.select().from(branches).where(eq(branches.restaurantId, restaurantId))
  );
}
