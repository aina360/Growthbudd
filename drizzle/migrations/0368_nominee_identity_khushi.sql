-- Khushi Wealth Private Limited (ARN-195636), 2026-12-16: a client's nominee
-- form asks for an Identity Type (PAN Card, Passport, Driving Licence, Aadhaar
-- Card), an Identity Number and one Document Upload, in place of the PAN and
-- Aadhaar numbers and their two uploads. Two per-firm switches
-- (src/config/feature-flags.ts): nomineeIdentityNumber, the layout Shah
-- Financial Services already has (0309), and nomineeFourIdTypes, the list
-- without Voter ID. Switched on here for this one firm, matched by its ARN.
--
-- Idempotent. Only these two keys of the firm's own override are set. Nominee
-- data already saved is not touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"nomineeIdentityNumber": true, "nomineeFourIdTypes": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '195636')
   AND (COALESCE(s.feature_flags_override ->> 'nomineeIdentityNumber', 'false') <> 'true'
     OR COALESCE(s.feature_flags_override ->> 'nomineeFourIdTypes', 'false') <> 'true');
