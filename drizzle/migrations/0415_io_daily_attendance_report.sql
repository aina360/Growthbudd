-- Daily attendance report (Investment Options, 2026-12-25): a PDF of every team member's entry and
-- exit times on the Attendance page, for Owner / Admin logins. For Investment Options only, matched
-- by its tenant id (a database without that firm changes nothing). No schema change.
-- subscriptions and users carry FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"dailyAttendanceReport": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND COALESCE(s.feature_flags_override ->> 'dailyAttendanceReport', 'false') <> 'true';

-- An owner with a customised permission list has only what it names (mayDownloadAttendanceReport), so
-- the new permission is added to theirs; it can be unticked. They sign in once more to pick it up.
UPDATE users
   SET permissions = permissions || '["attendance.report.download"]'::jsonb,
       sessions_invalid_after = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND 'owner' = ANY(roles)
   AND permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND jsonb_array_length(permissions) > 0
   AND NOT permissions ? 'attendance.report.download';
