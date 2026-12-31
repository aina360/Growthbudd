-- We Care Freedom Wealth (ARN-249212), 2026-12-31. Three per-firm switches
-- (src/config/feature-flags.ts), switched on here for this one firm, matched by
-- its ARN; any other firm gets them from Aina Admin -> the firm -> Feature flags:
--   trimmedFinancialList   New task's Financial list leaves out the standard
--                          requests the firm's own ones stand in for
--   taskTransactThrough    a Financial row picks Transact Through
--   taskRowWorkStatuses    a Financial row's Status offers the steps in between
--
-- No schema change (both values live in the task's meta). Idempotent; only these
-- keys of the firm's own override are set.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"trimmedFinancialList": true, "taskTransactThrough": true, "taskRowWorkStatuses": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb)
       @> '{"trimmedFinancialList": true, "taskTransactThrough": true, "taskRowWorkStatuses": true}'::jsonb);
