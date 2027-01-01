-- We Care Freedom Wealth (ARN-249212), 2027-01-01: what was left from the WCA
-- insurance CRM. Three columns (additive, unused by any other firm) and six
-- per-firm switches (src/config/feature-flags.ts), on here for this one firm,
-- matched by its ARN:
--   clientGstin          GSTIN on the client, carried to RFQs and policies
--   meetingReminders     more than one reminder on a meeting, attendees too
--   attendanceLocation   a map link beside each clock-in and clock-out
--   equityTasks          New task: Equity Team, with its own request list
--   meetingDelete        delete any meeting, completed ones too
--   leadAssign           Edit and Assign on the lead page, for its RM too

ALTER TABLE insurance_issuance_settings ADD COLUMN IF NOT EXISTS auto_remind_since timestamptz;

-- Minutes before the start; NULL = the one reminder 15 minutes before.
ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS reminder_minutes integer[];
ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS remind_attendees boolean NOT NULL DEFAULT false;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"clientGstin": true, "meetingReminders": true, "attendanceLocation": true, "equityTasks": true, "meetingDelete": true, "leadAssign": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"clientGstin": true, "meetingReminders": true, "attendanceLocation": true, "equityTasks": true, "meetingDelete": true, "leadAssign": true}'::jsonb);
