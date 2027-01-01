-- Shah Financial Services (ARN-173086), 2026-12-31: IDCW schemes are wanted again,
-- and SIF on a Financial task. Four keys of the firm's own feature flag override
-- (src/config/feature-flags.ts):
--   regularGrowthSchemesOnly  off  (0311 switched it on, which hid IDCW)
--   hideDirectSchemes         on   Direct plans stay left out
--   taskSifRequests           on   SIF and SIF Redemption on the Financial list
--   sifSchemes                on   Sync from AMFI files SIF strategies; a SIF row searches them
--
-- No schema change, no scheme row touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"regularGrowthSchemesOnly": false, "hideDirectSchemes": true, "taskSifRequests": true, "sifSchemes": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086');
