-- Tenant isolation for customers (same pattern as 0001/0004/.../0014), plus a
-- one-off backfill so orders placed before Phase 8 also get customer records.

ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "customers"
  USING (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'true'
    OR "restaurant_id" = current_setting('app.current_restaurant_id', true)
  );

-- Backfill. FORCE RLS applies to the migration role too, so bypass for this
-- transaction only (is_local = true: reverts at commit).
SELECT set_config('app.bypass_rls', 'true', true);

-- Same normalisation as src/lib/customers/phone.ts: keep digits and a leading
-- '+', require at least 7 digits.
WITH normalised AS (
  SELECT
    "restaurant_id",
    CASE WHEN "customer_phone" ~ '^\s*\+' THEN '+' ELSE '' END
      || regexp_replace("customer_phone", '[^0-9]', '', 'g') AS phone,
    "customer_name",
    "customer_email",
    "placed_at"
  FROM "orders"
  WHERE "customer_phone" IS NOT NULL
),
valid AS (
  SELECT * FROM normalised WHERE length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 7
),
latest AS (
  SELECT DISTINCT ON ("restaurant_id", phone)
    "restaurant_id", phone, "customer_name", "customer_email"
  FROM valid
  ORDER BY "restaurant_id", phone, "placed_at" DESC
),
firsts AS (
  SELECT "restaurant_id", phone, min("placed_at") AS first_seen
  FROM valid GROUP BY "restaurant_id", phone
)
INSERT INTO "customers" ("id", "restaurant_id", "phone", "name", "email", "first_seen_at")
SELECT md5(random()::text || clock_timestamp()::text || l.phone || l."restaurant_id"),
       l."restaurant_id", l.phone, l."customer_name", l."customer_email", f.first_seen
FROM latest l
JOIN firsts f USING ("restaurant_id", phone)
ON CONFLICT DO NOTHING;

UPDATE "orders" o
SET "customer_id" = c."id"
FROM "customers" c
WHERE o."customer_id" IS NULL
  AND o."customer_phone" IS NOT NULL
  AND c."restaurant_id" = o."restaurant_id"
  AND c."phone" = CASE WHEN o."customer_phone" ~ '^\s*\+' THEN '+' ELSE '' END
                  || regexp_replace(o."customer_phone", '[^0-9]', '', 'g');
