-- Extends the same tenant-isolation pattern (see 0001, 0004) to the Phase 3
-- menu tables. All four carry restaurant_id directly, so this is a direct
-- copy of the existing policy shape -- no new design decision needed, which
-- is exactly the payoff described in ARCHITECTURE.md's multi-tenancy
-- section for keeping restaurant_id on every tenant-owned table.

ALTER TABLE "menu_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "menu_categories"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "menu_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "menu_items"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "menu_item_variants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_item_variants" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "menu_item_variants"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "menu_addons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_addons" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "menu_addons"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
