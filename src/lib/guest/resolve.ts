import { eq, and } from "drizzle-orm";
import { db, withRlsContext } from "@/db/client";
import { restaurants, branches, tables, tableTokens } from "@/db/schema";

export class InvalidOrderingLinkError extends Error {
  constructor(message = "This ordering link is no longer valid") {
    super(message);
    this.name = "InvalidOrderingLinkError";
  }
}

export interface ResolvedTable {
  restaurant: typeof restaurants.$inferSelect;
  branch: typeof branches.$inferSelect;
  table: typeof tables.$inferSelect;
}

/**
 * Resolves a public QR/NFC ordering URL (/order/{slug}/{tableToken}) to the
 * restaurant/branch/table it points at. This is the one legitimate place in
 * the app that doesn't know a restaurantId in advance -- see the RLS
 * carve-out this depends on (drizzle/0008_rls_coupons_and_token_lookup.sql)
 * and the comment on table_tokens in src/db/schema.ts, foreshadowed since
 * Phase 2.
 *
 * `slug` and `token` must both resolve to the same table, and every link in
 * the chain (token, table, branch, restaurant) must be active. Any single
 * failure throws the same generic error -- there's no guest to usefully
 * disambiguate "wrong slug" from "revoked token" for, and doing so would
 * only help someone probing for valid tokens.
 */
export async function resolveTableByToken(slug: string, token: string): Promise<ResolvedTable> {
  // `restaurants` carries no RLS policy (it's the tenant root, not a
  // tenant-owned table -- see src/lib/tenant/slug.ts for the same bare-`db`
  // pattern), so a lookup by its public slug needs no special context.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant || !restaurant.isActive) throw new InvalidOrderingLinkError();

  const [tokenRow] = await withRlsContext({ lookupToken: token }, (tx) =>
    tx
      .select()
      .from(tableTokens)
      .where(and(eq(tableTokens.token, token), eq(tableTokens.isActive, true)))
      .limit(1)
  );
  // A token that doesn't exist/is revoked, or that belongs to a different
  // restaurant than the slug in the URL, are treated identically.
  if (!tokenRow || tokenRow.restaurantId !== restaurant.id) {
    throw new InvalidOrderingLinkError();
  }

  return withRlsContext({ restaurantId: restaurant.id }, async (tx) => {
    const [table] = await tx
      .select()
      .from(tables)
      .where(and(eq(tables.id, tokenRow.tableId), eq(tables.isActive, true)))
      .limit(1);
    if (!table) throw new InvalidOrderingLinkError();

    const [branch] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.id, table.branchId), eq(branches.isActive, true)))
      .limit(1);
    if (!branch) throw new InvalidOrderingLinkError();

    return { restaurant, branch, table };
  });
}
