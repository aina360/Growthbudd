-- Khushi Wealth Private Limited (ARN-195636), 2026-12-21: on the client document upload form the
-- Passport-size photograph is optional, and "Bank statement / passbook" and "Cancelled cheque" are
-- one document, "Bank statement / Cancelled Cheque / Passbook (Last 3 months)". That is the per-firm
-- switch "Onboarding documents: one bank proof, photo optional" (feature flag
-- onboardingBankProofOneDoc, src/config/feature-flags.ts). Switched on here for this one firm,
-- matched by its ARN; any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No client data is touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

-- The ARN's digits must be exactly 195636.
UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"onboardingBankProofOneDoc": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '195636')
   AND COALESCE(s.feature_flags_override ->> 'onboardingBankProofOneDoc', 'false') <> 'true';
