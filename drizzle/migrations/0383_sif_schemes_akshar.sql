-- Akshar Invest (ARN-110756), 2026-12-18: SIF (Specialised Investment Fund) strategies
-- are filed in the firm's Scheme Master. That is the per-firm switch "Schemes: SIF
-- strategies in the Scheme Master" (feature flag sifSchemes, src/config/feature-flags.ts):
-- "Sync from AMFI" then also reads AMFI's SIF list. Switched on here for this one firm,
-- matched by its ARN; any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No scheme row is
-- written here: the strategies arrive on the firm's next "Sync from AMFI".

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"sifSchemes": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'sifSchemes', 'false') <> 'true';
