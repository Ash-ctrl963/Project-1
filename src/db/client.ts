import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

declare global {
  // eslint-disable-next-line no-var
  var __pgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
}

// Reuse the pool across Next.js hot-reloads / module re-evaluations in dev.
const pool = global.__pgPool ?? createPool();
if (process.env.NODE_ENV !== "production") {
  global.__pgPool = pool;
}

export const db = drizzle(pool, { schema });
export { pool };

/** The transaction-callback parameter type, shared so service modules don't each re-derive it. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface RlsContext {
  /** The authenticated caller's user id. Always set for any logged-in request. */
  userId?: string;
  /**
   * The tenant a request is scoped to. Omit for identity-only or
   * cross-tenant-discovery reads (e.g. "which restaurants am I a member
   * of?") -- the "own row" RLS carve-out on memberships covers those.
   */
  restaurantId?: string;
  /**
   * True only for a small set of trusted server-side flows that
   * legitimately create or touch a tenant before any membership exists
   * (new-restaurant registration) or that operate platform-wide
   * (SUPER_ADMIN tooling). Never derived from client input.
   */
  bypassRls?: boolean;
  /**
   * The Phase 4 guest-ordering bootstrap carve-out (see
   * drizzle/0008_rls_coupons_and_token_lookup.sql): set ONLY to the exact
   * table token a guest presented in their QR/NFC URL, and ONLY for the
   * single read that resolves it (src/lib/guest/resolve.ts). Lets that one
   * table_tokens row be read before restaurantId is known, without opening
   * up a blanket bypass -- the underlying policy excludes this carve-out
   * from WITH CHECK, so it can never be used to write.
   */
  lookupToken?: string;
  /**
   * The Phase 5 equivalent of `lookupToken`, for guest order tracking (see
   * drizzle/0010_rls_orders.sql): set ONLY to the exact tracking token a
   * guest presented, and ONLY for the single read that resolves their own
   * order (getOrderByTrackingToken in src/lib/orders/service.ts). Same
   * constraints -- surfaces at most the one matching order row, and the
   * underlying policy excludes it from WITH CHECK so it can never write.
   */
  lookupOrderToken?: string;
}

/**
 * Runs `fn` inside a single Postgres transaction with session-local
 * settings that the Row-Level Security policies in drizzle/*.sql read to
 * enforce tenant isolation at the database layer -- as defense-in-depth
 * underneath the application-layer scoping every query already does.
 *
 * Every read or write that touches a tenant-owned table (branches,
 * memberships, tables, table_tokens, audit_logs) should go through this
 * rather than the bare `db` export, so the two layers of enforcement never
 * drift apart.
 */
export async function withRlsContext<T>(
  context: RlsContext,
  fn: (tx: Tx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    // set_config(..., true) scopes each setting to this transaction only.
    await tx.execute(
      sql`select
        set_config('app.current_user_id', ${context.userId ?? ""}, true),
        set_config('app.current_restaurant_id', ${context.restaurantId ?? ""}, true),
        set_config('app.bypass_rls', ${context.bypassRls ? "true" : "false"}, true),
        set_config('app.lookup_token', ${context.lookupToken ?? ""}, true),
        set_config('app.lookup_order_token', ${context.lookupOrderToken ?? ""}, true)`
    );
    return fn(tx);
  });
}
