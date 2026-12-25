-- Shah Financial Services (ARN-173086), 2026-12-25: when a task is completed, each
-- sub-task still open and assigned to someone becomes that person's own task. That
-- is the per-firm switch "Tasks: open sub-tasks become tasks" (feature flag
-- subTasksBecomeTasks, src/config/feature-flags.ts), switched on here for this one
-- firm, matched by its ARN. Tasks completed before this are not changed.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction. Idempotent.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"subTasksBecomeTasks": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'subTasksBecomeTasks', 'false') <> 'true';
