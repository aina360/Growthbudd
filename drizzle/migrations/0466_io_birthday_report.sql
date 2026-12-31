-- Birthday report (Investment Options, 2026-12-31): Reports → Birthday Report, the clients whose
-- birthday falls this month or in the months picked, with a PDF / Excel download. For Investment
-- Options only, matched by its tenant id (a database without that firm changes nothing). No schema change.
-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"birthdayReport": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND COALESCE(s.feature_flags_override ->> 'birthdayReport', 'false') <> 'true';
