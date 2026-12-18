-- Akshar Invest (ARN-110756), 2026-12-18: on the Tasks board the Blocked column
-- stands after Completed (Open, In Progress, Completed, Blocked, Cancelled). That is
-- the per-firm switch "Tasks: Blocked column after Completed on the board" (feature
-- flag taskBoardBlockedLast, src/config/feature-flags.ts). Switched on here for this
-- one firm, matched by its ARN; any other firm gets it from Aina Admin -> the firm
-- -> Feature flags.
--
-- Idempotent. Only the one key of the firm's own override is set. No task data is touched.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskBoardBlockedLast": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'taskBoardBlockedLast', 'false') <> 'true';
