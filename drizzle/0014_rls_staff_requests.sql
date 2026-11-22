-- Tenant isolation for staff_requests, same pattern as 0001/0004/0006/0008/
-- 0010/0012. Guests create requests through the server after resolving the
-- table/order token to a restaurant, so no token carve-out is needed here:
-- the server re-scopes to that restaurant before writing.

ALTER TABLE "staff_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "staff_requests"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
