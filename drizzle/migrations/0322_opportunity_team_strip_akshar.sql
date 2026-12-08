-- Akshar Invest (ARN-110756), 2026-12-08: the Opportunities module shows the
-- owner a button per team member with their number of opportunities, and a
-- click lists that person's. That is the per-firm switch "Opportunities:
-- buttons by team member" (feature flag opportunityTeamStrip,
-- src/config/feature-flags.ts). Switched on here for this one firm, matched by
-- its ARN; any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No
-- opportunity data is touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"opportunityTeamStrip": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'opportunityTeamStrip', 'false') <> 'true';
