-- Extends the tenant-isolation pattern (0001, 0004, 0006, 0008) to the
-- Phase 5 order tables. All five carry restaurant_id directly, so four of
-- them are a direct copy of the existing policy shape.

ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "order_items"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "order_item_addons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_item_addons" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "order_item_addons"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "order_status_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_status_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "order_status_events"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "coupon_redemptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "coupon_redemptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "coupon_redemptions"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

-- `orders` gets one extra read-only carve-out, for guest order tracking.
--
-- Order CREATION needs no carve-out: the guest presents a table token,
-- resolveTableByToken() turns it into a restaurant server-side, and the
-- insert then runs under a normal app.current_restaurant_id context. The
-- token is the credential, exactly as in 0008.
--
-- Order TRACKING is the new case: a guest returning to /order-status has no
-- account and no table token in hand, only the tracking token handed to them
-- at checkout. Same bootstrap shape as 0002's "own row" and 0008's
-- table-token lookup: a single row becomes visible if it matches a
-- session-local token the app sets ONLY for that one lookup (see
-- getOrderByTrackingToken in src/lib/orders/service.ts), set to exactly the
-- token the guest presented -- never a wildcard, never derived from
-- anything else. It can surface at most the one matching row, never a
-- listing of any tenant's orders.
--
-- Deliberately absent from WITH CHECK: a guest can READ their order this
-- way but can never insert or update one with it. Status changes are
-- staff-only and go through the authenticated admin path.
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "orders"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
    OR "tracking_token" = current_setting('app.lookup_order_token', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
