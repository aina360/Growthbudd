-- Akshar Invest (ARN-110756), 2026-12-18: Direct plans are left out of the firm's
-- Scheme Master and every scheme search. That is the per-firm switch "Schemes: leave
-- out Direct plans" (feature flag hideDirectSchemes, src/config/feature-flags.ts), the
-- one Ahpal got in 0343. Switched on here for this one firm, matched by its ARN; any
-- other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No scheme row is
-- deleted or changed: Direct plans are left out when the CRM reads the list (holdings,
-- transactions and SIPs in a Direct plan are untouched). Switch it off to bring them back.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"hideDirectSchemes": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'hideDirectSchemes', 'false') <> 'true';
