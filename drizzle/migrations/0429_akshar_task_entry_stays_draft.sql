-- Akshar Invest (ARN-110756), 2026-12-29: the Business Entry a financial task books
-- stays a Draft when the task is completed, until someone confirms it. That is the
-- per-firm switch "Business entries: tasks leave them in Draft" (feature flag
-- taskEntryStaysDraft, src/config/feature-flags.ts), switched on here for this one
-- firm by its ARN. Entries already confirmed are not changed.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction. Idempotent.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskEntryStaysDraft": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'taskEntryStaysDraft', 'false') <> 'true';
