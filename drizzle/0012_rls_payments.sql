-- Tenant isolation for the Phase 6 payment tables, same pattern as
-- 0001/0004/0006/0008/0010.

ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "payments"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "refunds"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

-- "webhook_events" is deliberately NOT under RLS.
--
-- Every other table in this schema carries a restaurant_id and is scoped to
-- it. This one cannot be: a webhook is received before we know which tenant
-- it concerns (that's resolved afterwards, by looking up the payment it
-- references), and an unmatchable delivery still has to be recorded -- that
-- is precisely what makes the idempotency ledger trustworthy. Putting it
-- under a tenant policy would mean either failing those inserts or
-- inventing a fake tenant for them.
--
-- It is safe to leave unscoped because it holds no tenant-identifying
-- business data: only the provider's own event id, event type, signature
-- validity, and the raw payload. It is written exclusively by the webhook
-- route (server-only) and is never read by any tenant-facing endpoint.
-- If that ever changes -- if anything reads this table on behalf of a
-- restaurant -- it needs a restaurant_id and a policy first.
