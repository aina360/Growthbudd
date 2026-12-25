-- Daily task report (Investment Options): the morning email also goes to asharlic@gmail.com
-- (the owner's request, 2026-12-25). Both addresses go on one mail. Only the address 0374 wrote
-- is replaced, so a value changed since is left alone.
-- dashboard_settings carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE dashboard_settings
   SET settings = jsonb_set(settings, '{dailyTaskReport,to}', to_jsonb('harshad@investmentoptions.in, asharlic@gmail.com'::text)),
       updated_at = now()
 WHERE tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND settings -> 'dailyTaskReport' ->> 'to' = 'harshad@investmentoptions.in';
