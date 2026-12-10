-- Akshar Invest (ARN-110756), 2026-12-09: Referrals and Referred By on the client
-- page ask for more. A referral shows the person's PAN and mobile (from their CRM
-- record) with a relationship chosen from a list and a link to their profile;
-- Referred By takes the person's name, PAN and mobile, the relationship and
-- whether they are a client. That is the per-firm switch "Referrals: details"
-- (feature flag referralDetails, src/config/feature-flags.ts), switched on here
-- for this one firm, matched by its ARN; any other firm gets it from Aina Admin
-- -> the firm -> Feature flags.
--
-- A referrer who is a client keeps only the link (investors.referred_by_investor_id);
-- their PAN and mobile are read from their own record. These three columns hold
-- what was typed about a referrer who is NOT a client, and the relationship either way.
--
-- Idempotent. Columns are nullable and unused by every other firm.

ALTER TABLE investors ADD COLUMN IF NOT EXISTS referred_by_relation text;
ALTER TABLE investors ADD COLUMN IF NOT EXISTS referred_by_pan text;
ALTER TABLE investors ADD COLUMN IF NOT EXISTS referred_by_mobile text;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"referralDetails": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'referralDetails', 'false') <> 'true';
