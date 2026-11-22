import { describe, it, expect } from "vitest";
import { pool } from "@/db/client";

/**
 * Structural guard: any table that carries a restaurant_id must have row-level
 * security ENABLED and FORCED with at least one policy. A future migration
 * that adds a tenant table and forgets RLS fails here, not in production.
 */
describe("row-level security coverage", () => {
  it("every table with a restaurant_id column has forced RLS and a policy", async () => {
    const { rows } = await pool.query(`
      SELECT c.relname AS table_name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
             (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname)::int AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'restaurant_id')
      ORDER BY 1`);
    expect(rows.length).toBeGreaterThan(15);
    const bad = rows.filter((r) => !r.enabled || !r.forced || r.policies < 1).map((r) => r.table_name);
    expect(bad).toEqual([]);
  });

  it("the only tables without RLS are the documented, tenant-less ones", async () => {
    const { rows } = await pool.query(`
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`);
    const names = rows.map((r) => r.relname);
    // restaurants/users are tenant roots; sessions is user-level auth state
    // (hashed refresh tokens, no tenant column, only reached server-side by
    // session id); webhook_events is documented in drizzle/0012. Anything
    // else appearing here is a new unscoped table and must be justified.
    for (const n of names) {
      expect(["restaurants", "users", "sessions", "webhook_events", "__drizzle_migrations"]).toContain(n);
    }
  });
});
