-- Extends the same tenant-isolation pattern (see 0001, 0004, 0006) to the
-- Phase 4 coupons table -- a direct copy of the existing policy shape,
-- since coupons carries restaurant_id directly like everything else.

ALTER TABLE "coupons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "coupons" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "coupons"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

-- Table-token lookup carve-out for Phase 4 guest ordering. Foreshadowed in
-- schema.ts's comment on table_tokens back in Phase 2: resolving a table
-- from its QR/NFC token is an unauthenticated, restaurant-unknown-in-advance
-- request -- the token itself is the credential, the same bootstrap shape as
-- the memberships "own row" carve-out added in 0002.
--
-- A table_tokens row becomes visible if it matches a session-local token
-- the app sets ONLY for this one lookup (see resolveTableByToken in
-- src/lib/guest/resolve.ts, which sets app.lookup_token to exactly the
-- token the guest presented in their URL -- never a wildcard, never derived
-- from anything else). This can only ever surface the single row matching
-- that exact token, never a listing of any tenant's tokens, and the
-- carve-out is deliberately absent from WITH CHECK -- a guest lookup can
-- read a token this way but can never use it to write/insert one.
DROP POLICY IF EXISTS "tenant_isolation" ON "table_tokens";
CREATE POLICY "tenant_isolation" ON "table_tokens"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
    OR "token" = current_setting('app.lookup_token', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );
