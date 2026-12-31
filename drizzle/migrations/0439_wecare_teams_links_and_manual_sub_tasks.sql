-- We Care Freedom Wealth, 2026-12-30:
--   * an online meeting saved with no link gets a Microsoft Teams link (flag teamsMeetings; it does
--     nothing until the owner connects the firm's Microsoft 365 in Settings, Integrations);
--   * a request chosen on a new task no longer fills in its sub-tasks (flag manualSubTasks, as at
--     Investment Options). Sub-tasks already on tasks stay.
-- One nullable column for every firm: the Teams meeting behind a link the CRM made, so moving or
-- calling off the meeting reaches Teams. The switches go on for We Care only, matched by its tenant id.
ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS teams_meeting_id text;

-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"manualSubTasks": true, "teamsMeetings": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
