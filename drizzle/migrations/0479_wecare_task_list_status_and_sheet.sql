-- We Care Freedom Wealth (ARN-249212), 2026-12-31. Two per-firm switches
-- (src/config/feature-flags.ts), switched on here for this one firm, matched by
-- its ARN; any other firm gets them from Aina Admin -> the firm -> Feature flags:
--   taskListStatus   a Status box on each row of the Tasks list
--   taskSheetView    a Sheet view in Tasks, as in Clients
--
-- No schema change. Idempotent; only these keys of the firm's own override are set.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"taskListStatus": true, "taskSheetView": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"taskListStatus": true, "taskSheetView": true}'::jsonb);
