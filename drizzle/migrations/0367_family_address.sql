-- A family can hold the household's address (2026-12-16). Members take it, as they
-- already take the head's address and the family's review frequency
-- (src/lib/families/shared-details.ts). Empty for every family until someone types one.
ALTER TABLE families ADD COLUMN IF NOT EXISTS address jsonb;

-- Ahpal Financial Services LLP (ARN-320014) types that address, and its own family
-- code, on New family: feature flag familyAddressAndCode (src/config/feature-flags.ts),
-- switched on here for this one firm, matched by its ARN. Any other firm gets it from
-- Aina Admin -> the firm -> Feature flags. Idempotent; only the one key is set.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag, local to this transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"familyAddressAndCode": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '320014')
   AND COALESCE(s.feature_flags_override ->> 'familyAddressAndCode', 'false') <> 'true';
