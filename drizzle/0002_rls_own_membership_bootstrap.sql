-- Fixes a chicken-and-egg gap in the original tenant_isolation policy on
-- "memberships": resolving *which* restaurant(s) a user belongs to (login,
-- session lookup, the "switch restaurant" list) is a query with no
-- restaurant_id yet -- that is literally what it's discovering. The
-- original policy had no way to allow that, which silently zeroed out
-- every membership read outside of an already-tenant-scoped transaction.
--
-- Fix: a membership row is also visible/writable if it belongs to the
-- currently authenticated user (app.current_user_id), regardless of
-- restaurant_id. This mirrors the standard "auth.uid() = user_id" bootstrap
-- pattern used by e.g. Supabase RLS -- it lets a user always see their own
-- memberships without granting visibility into anyone else's.

DROP POLICY IF EXISTS "tenant_isolation" ON "memberships";

CREATE POLICY "tenant_isolation" ON "memberships"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
    OR "user_id" = current_setting('app.current_user_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
    OR "user_id" = current_setting('app.current_user_id', true)
  );
