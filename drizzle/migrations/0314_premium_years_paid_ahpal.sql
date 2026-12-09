-- Ahpal Financial Services LLP (ARN-320014), 2026-12-04: on General Insurance
-- policies the term is "No of Years Premium Paid"; next premium / renewal due is
-- start + years - 1 day and the expiry date is start + years. That is the
-- per-firm switch "General Insurance: No of Years Premium Paid" (feature flag
-- insurancePremiumYearsPaid, src/config/feature-flags.ts). Switched on here for
-- this one firm, matched by its ARN; any other firm gets it from Aina Admin ->
-- the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No saved
-- policy is changed.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insurancePremiumYearsPaid": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '320014')
   AND COALESCE(s.feature_flags_override ->> 'insurancePremiumYearsPaid', 'false') <> 'true';
