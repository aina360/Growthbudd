-- Shah Financial Services (ARN-173086), 2026-12-25: a person's own Relationship
-- Manager Dashboard counts the tasks they are a collaborator on, not only those
-- assigned to them. That is the per-firm switch "Dashboard: show tasks you
-- collaborate on" (feature flag collaboratorTasksOnDashboard,
-- src/config/feature-flags.ts), switched on here for this one firm by its ARN.
--
-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction. Idempotent.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"collaboratorTasksOnDashboard": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '173086')
   AND COALESCE(s.feature_flags_override ->> 'collaboratorTasksOnDashboard', 'false') <> 'true';
