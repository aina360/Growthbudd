-- A service request can be raised for a family (2026-12-21): search a family, then pick the
-- whole family or chosen members; one request is opened for each person, so it shows on each
-- client's profile. Feature flag serviceRequestForFamily (src/config/feature-flags.ts), switched
-- on here for Ahpal Financial Services LLP (ARN-320014), matched by ARN. Other firms get it from
-- Aina Admin -> the firm -> Feature flags. Idempotent; only the one key is set.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN across tenants,
-- so it runs with the platform flag, local to this transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"serviceRequestForFamily": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '320014')
   AND COALESCE(s.feature_flags_override ->> 'serviceRequestForFamily', 'false') <> 'true';
