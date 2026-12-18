-- Shah Financial Services (ARN-173086), 2026-12-18: on the Tasks list the Client / Lead
-- column comes first and the Task column second. That is the per-firm switch "Tasks:
-- Client / Lead column first, Task second" (feature flag taskClientColumnFirst,
-- src/config/feature-flags.ts). Switched on here for this one firm, matched by its ARN;
-- any other firm gets it from Aina Admin -> the firm -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No task data is touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskClientColumnFirst": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'taskClientColumnFirst', 'false') <> 'true';
