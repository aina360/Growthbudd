-- Daily task report (Investment Options, 2026-12-17): a PDF of a day's tasks on the Tasks page
-- for Owner / Admin logins, and the report of the day before by email every morning.
-- For Investment Options only. Who is emailed is the firm's own setting, so no other firm's
-- tasks can reach that address and switching the flag on elsewhere sends nothing by itself.
-- subscriptions, users and dashboard_settings carry FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"dailyTaskReport": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;

INSERT INTO dashboard_settings (tenant_id, settings, updated_at)
SELECT t.id, '{"dailyTaskReport": {"to": "harshad@investmentoptions.in"}}'::jsonb, now()
  FROM tenants t
 WHERE t.id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
ON CONFLICT (tenant_id) DO UPDATE
  SET settings = COALESCE(dashboard_settings.settings, '{}'::jsonb) || EXCLUDED.settings,
      updated_at = now();

-- An owner with a customised permission list has only what it names (mayDownloadDailyReport), so the
-- new permission is added to theirs; it can be unticked. They sign in once more to pick it up.
UPDATE users
   SET permissions = permissions || '["task.report.download"]'::jsonb,
       sessions_invalid_after = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND 'owner' = ANY(roles)
   AND permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND jsonb_array_length(permissions) > 0
   AND NOT permissions ? 'task.report.download';
