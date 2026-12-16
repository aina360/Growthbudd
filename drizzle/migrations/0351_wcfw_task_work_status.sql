-- 0351 — We Care: Financial task work status, task owner, PAN/CAN in the client search (2026-12-16).
--
-- Switches two per-firm flags on for We Care Freedom Wealth, matched by its
-- tenant id (a database without that firm changes nothing):
--   taskFinancialWorkStatus — a Financial task's Status offers Started, In Process,
--     Link Sent, Link Approved, Link Not Approved, Not Solved, Rejected, with a
--     reason for the last three (lib/tasks/work-status.ts);
--   taskOwnerPicker — New task and the task page choose the Task Owner (who it is from);
--   clientPickerIds — the New business entry's client search shows PAN and CAN.
-- Only those keys of the firm's own override are set. No schema change.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
         || '{"taskFinancialWorkStatus": true, "taskOwnerPicker": true, "clientPickerIds": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND (COALESCE(s.feature_flags_override ->> 'taskFinancialWorkStatus', 'false') <> 'true'
     OR COALESCE(s.feature_flags_override ->> 'taskOwnerPicker', 'false') <> 'true'
     OR COALESCE(s.feature_flags_override ->> 'clientPickerIds', 'false') <> 'true');
