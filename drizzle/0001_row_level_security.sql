-- Defense-in-depth tenant isolation.
--
-- The application layer NEVER trusts a client-supplied restaurantId (see
-- src/lib/tenant/context.ts) and always scopes queries from the caller's
-- Membership. These policies enforce the same rule inside Postgres itself,
-- so a bug that ever omitted a WHERE restaurant_id = ... clause would fail
-- closed (return/affect zero rows) instead of leaking another tenant's data.
--
-- The app connects as `app_user`, which OWNS these tables (via migrations),
-- so RLS must be explicitly FORCED -- table owners bypass RLS by default.
--
-- Two session-local settings (set per-request/transaction by the app, see
-- withTenantTransaction in src/db/client.ts):
--   app.current_restaurant_id  -- the tenant the current request is scoped to
--   app.bypass_rls             -- 'true' only for verified SUPER_ADMIN actions
--                                  that legitimately span tenants

ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "branches"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "memberships"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;

-- audit_logs.restaurant_id is nullable (platform-level actions), so those
-- rows are only visible/writable under an explicit bypass (SUPER_ADMIN).
CREATE POLICY "tenant_isolation" ON "audit_logs"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
