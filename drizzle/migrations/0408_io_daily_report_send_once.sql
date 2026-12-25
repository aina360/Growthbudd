-- Daily task report (Investment Options): send the report of 24 December once to asharlic@gmail.com
-- (the owner's request, 2026-12-25). The worker mails it to that address alone and removes the
-- request; the morning email is untouched. A request older than yesterday's report is dropped unsent.
-- dashboard_settings carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE dashboard_settings
   SET settings = jsonb_set(settings, '{dailyTaskReport,sendOnce}', '{"to": "asharlic@gmail.com", "date": "2026-12-24"}'::jsonb),
       updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND settings ? 'dailyTaskReport';
