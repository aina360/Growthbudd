-- Ahpal Financial Services LLP (ARN-320014), 2026-12-05: on a health policy
-- each insured member is chosen from the Client list (or added there first),
-- and the Insured address and Nominee columns are not asked. That is the
-- per-firm switch "Health policies: members from the Client list" (feature flag
-- insuranceMembersFromClients, src/config/feature-flags.ts). Switched on here
-- for this one firm, matched by its ARN; any other firm gets it from Aina Admin
-- -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No saved
-- policy is changed.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceMembersFromClients": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '320014')
   AND COALESCE(s.feature_flags_override ->> 'insuranceMembersFromClients', 'false') <> 'true';
