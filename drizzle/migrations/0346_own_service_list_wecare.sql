-- We Care Freedom Wealth (ARN-249212), 2026-12-12: the New task form's
-- Non-financial request list is the firm's own (their Zoho "Request For" list)
-- and has a search box. That is the per-firm switch "Tasks: own non-financial
-- request list, with search" (feature flag ownServiceList,
-- src/config/feature-flags.ts). Switched on here for this one firm, matched by
-- its ARN; any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No data is
-- touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"ownServiceList": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND COALESCE(s.feature_flags_override ->> 'ownServiceList', 'false') <> 'true';
