-- Investment Options, 2026-12-26: choosing the client on a policy fills its proposer too. The switch goes
-- on for Investment Options only, matched by its tenant id (a database without that firm changes nothing).

-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"proposerFromClient": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
