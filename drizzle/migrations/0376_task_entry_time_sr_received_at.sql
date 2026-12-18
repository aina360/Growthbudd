-- 0376 — Date AND time on a task's entry date, and a service request's received date-time (2026-12-18).
--
-- TASKS. Due date (due_at) and SLA due date (sla_due_at) are already timestamptz; the screens only
-- asked for a day. The ENTRY date was a plain day (entry_date, 0254), so it gets a moment of its own:
-- tasks.entry_at. entry_date STAYS, as the India day of entry_at, because the daily task report, the
-- client master and the import all read the day and must not change.
--
--   · INSERT with no entry_at: today (or no day) → now(); a past day with no time (an older writer, the
--     Excel import, the mobile app) → 10:00 that India day.
--   · entry_at written → entry_date follows it (India day).
--   · only entry_date written (an older writer moving the day) → entry_at moves to that day and keeps the
--     time of day it had.
-- The Timeline tracks entry_at in place of entry_date (a day change is an entry_at change too, so each
-- edit is listed once). record_task_history is the 0301 function with that one name swapped.
--
-- SERVICE REQUESTS. service_requests.received_at: when the request actually reached the firm — a client
-- messages on Friday night and the ticket is keyed on Monday. Existing rows = their created_at; a row
-- written by a path that does not know the column (public forms, the portal, an older app) gets now().
-- Readers use COALESCE(received_at, created_at).
--
-- Additive only: both columns are nullable, so the version still running during a deploy keeps working.

SELECT set_config('app.is_platform_admin', 'true', true);

-- ── Tasks: entry_at ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS entry_at timestamptz;

-- Entered the day it was created → the moment it was created; entered on another day → 10:00 that day.
-- The Timeline trigger is switched off for this one write: a backfill is not an edit anyone made, and it
-- would otherwise list "Entry Date changed" on every task in the book.
ALTER TABLE tasks DISABLE TRIGGER tasks_record_history;
UPDATE tasks
   SET entry_at = CASE
         WHEN entry_date IS NULL OR entry_date = (created_at AT TIME ZONE 'Asia/Kolkata')::date THEN created_at
         ELSE (entry_date::timestamp + time '10:00') AT TIME ZONE 'Asia/Kolkata'
       END
 WHERE entry_at IS NULL;
ALTER TABLE tasks ENABLE TRIGGER tasks_record_history;

CREATE OR REPLACE FUNCTION task_entry_at_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  was_time time;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.entry_at IS NULL THEN
      IF NEW.entry_date IS NULL OR NEW.entry_date = today THEN
        NEW.entry_at := now();
      ELSE
        NEW.entry_at := (NEW.entry_date::timestamp + time '10:00') AT TIME ZONE 'Asia/Kolkata';
      END IF;
    END IF;
    NEW.entry_date := (NEW.entry_at AT TIME ZONE 'Asia/Kolkata')::date;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.entry_at IS NULL THEN
    NEW.entry_at := OLD.entry_at; -- the moment of entry is never blanked
  END IF;
  IF NEW.entry_at IS DISTINCT FROM OLD.entry_at AND NEW.entry_at IS NOT NULL THEN
    NEW.entry_date := (NEW.entry_at AT TIME ZONE 'Asia/Kolkata')::date;
  ELSIF NEW.entry_date IS DISTINCT FROM OLD.entry_date AND NEW.entry_date IS NOT NULL THEN
    was_time := COALESCE((OLD.entry_at AT TIME ZONE 'Asia/Kolkata')::time, time '10:00');
    NEW.entry_at := (NEW.entry_date::timestamp + was_time) AT TIME ZONE 'Asia/Kolkata';
  END IF;
  RETURN NEW;
END $$;

-- Named so it fires after tasks_entry_and_closed_dates (0254), which fills a missing entry_date first.
DROP TRIGGER IF EXISTS tasks_entry_at_sync ON tasks;
CREATE TRIGGER tasks_entry_at_sync
  BEFORE INSERT OR UPDATE OF entry_date, entry_at ON tasks
  FOR EACH ROW
  EXECUTE FUNCTION task_entry_at_sync();

-- The Timeline: the 0301 function with entry_at tracked instead of entry_date.
CREATE OR REPLACE FUNCTION record_task_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid;
  o jsonb;
  n jsonb;
  k text;
  diff jsonb := '{}'::jsonb;
  tracked text[] := ARRAY[
    'title', 'description', 'remarks', 'type', 'priority', 'status', 'assignee_id', 'collaborator_ids',
    'due_at', 'sla_due_at', 'entry_at', 'remind_at', 'completed_at', 'department',
    'requires_approval', 'approval_status', 'approval_note', 'approved_by',
    'estimate_minutes', 'blocked_by_task_id', 'recurrence', 'recurrence_until',
    'related_investor_id', 'related_lead_id', 'related_service_request_id',
    'related_meeting_id', 'tags', 'deleted_at'
  ];
BEGIN
  -- Recording the history must never stop the task itself from being saved.
  BEGIN
    BEGIN
      actor := nullif(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN others THEN
      actor := NULL;
    END;

    IF TG_OP = 'INSERT' THEN
      INSERT INTO task_history (tenant_id, task_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, COALESCE(actor, NEW.created_by_id), 'created', '{}'::jsonb);
      RETURN NULL;
    END IF;

    o := to_jsonb(OLD);
    n := to_jsonb(NEW);
    FOREACH k IN ARRAY tracked LOOP
      IF o -> k IS DISTINCT FROM n -> k THEN
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      END IF;
    END LOOP;
    IF o #> '{meta,checklist}' IS DISTINCT FROM n #> '{meta,checklist}' THEN
      diff := diff || jsonb_build_object('checklist',
        jsonb_build_object('from', o #> '{meta,checklist}', 'to', n #> '{meta,checklist}'));
    END IF;

    IF diff <> '{}'::jsonb THEN
      INSERT INTO task_history (tenant_id, task_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, actor, 'updated', diff);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_task_history failed for task %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

-- ── Service requests: received_at ─────────────────────────────────────────────────────────────────
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS received_at timestamptz;

UPDATE service_requests SET received_at = created_at WHERE received_at IS NULL;

ALTER TABLE service_requests ALTER COLUMN received_at SET DEFAULT now();

CREATE INDEX IF NOT EXISTS service_requests_received_idx ON service_requests (tenant_id, received_at);
