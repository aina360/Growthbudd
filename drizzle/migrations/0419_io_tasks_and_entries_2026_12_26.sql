-- Investment Options, 2026-12-26: Platform on a Financial task row, the client's bank on a Business
-- Entry, the Task MIS report, no automatic sub-tasks, a sub-task finished by the person it was given to, Previous page on
-- Transactions, and Business Entry lines checked against the registrar's SIP register and typed folios.
-- One nullable column for every firm; the switches go on for Investment Options only, matched by its
-- tenant id (a database without that firm changes nothing).
ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS client_bank text;

-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"rtaEntryCheck": true, "manualSubTasks": true, "subTaskOwnStep": true, "taskPlatform": true, "businessEntryBank": true, "taskMis": true, "transactionsPaging": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
