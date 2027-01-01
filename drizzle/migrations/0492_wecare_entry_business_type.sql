-- We Care Freedom Wealth (ARN-249212), 2027-01-01: a Business Entry asks Business Type
-- (Liquid, Equity, Liquid to Equity). A per-firm switch (entryBusinessType), on here for
-- this one firm, matched by its ARN. Idempotent.

ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS business_type text;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"entryBusinessType": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"entryBusinessType": true}'::jsonb);
