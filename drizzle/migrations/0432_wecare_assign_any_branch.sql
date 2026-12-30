-- 0432 — We Care: a task can be given to a team member of any branch (2026-12-30).
--
-- Switches the per-firm flag taskAssignAnyBranch on for We Care Freedom Wealth,
-- matched by its tenant id (a database without that firm changes nothing). The
-- Ahmedabad and Delhi branches have one person each and the back office sits in
-- Anand, so the same-branch rule left them nobody to assign to
-- (lib/mobile/record-access.ts). Only that key of the override is set.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskAssignAnyBranch": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'taskAssignAnyBranch', 'false') <> 'true';
