-- Shah Financial Services (ARN-173086), 2026-12-18: the Tasks list and board show the
-- client's name before the task's subject ("Client name · Task subject"). That is the
-- per-firm switch "Tasks: client's name before the task subject" (feature flag
-- taskClientFirstTitle, src/config/feature-flags.ts). Switched on here for this one
-- firm, matched by its ARN; any other firm gets it from Aina Admin -> the firm ->
-- Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No task data is touched
-- (the stored title is unchanged; this is only how the list and board draw it).

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskClientFirstTitle": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'taskClientFirstTitle', 'false') <> 'true';
