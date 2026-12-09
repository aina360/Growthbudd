-- 0317 — Investment Options team feedback, batch 1 (2026-12-07).
--
-- 1. business_entries.cheque_no / cheque_date — a Physical entry's cheque
--    (empty for every existing entry and every other firm).
-- 2. Per-firm flags for Investment Options only (config/feature-flags.ts):
--    calendarTaskNames, tasksDefaultMine, taskFilesToClientDocs,
--    businessEntryPhysical. Matched by the firm's tenant id; only those keys of
--    the firm's own override are set.

ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS cheque_no text;
ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS cheque_date date;

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"calendarTaskNames": true, "tasksDefaultMine": true, "taskFilesToClientDocs": true, "businessEntryPhysical": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
