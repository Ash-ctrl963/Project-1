-- Extends the tenant_isolation RLS pattern (see 0001, 0002) to Phase 2's
-- new tenant-owned tables. Both carry restaurant_id directly (table_tokens'
-- is denormalized from its table for exactly this reason), so the same
-- policy shape applies with no per-table special-casing.

ALTER TABLE "tables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tables" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "tables"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "table_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "table_tokens" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON "table_tokens"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
