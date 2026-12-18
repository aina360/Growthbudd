-- 0380 — A meeting's history: when it was scheduled and by whom, and every change to it
-- field by field. The meeting page's "View Timeline" button reads it, the same as the
-- task (0284), opportunity (0312) and client (0370) Timelines.
--
-- A meeting is changed from many places (its page, the list's bulk bar, the lead
-- journey, no-show / completed helpers, the Excel import, the mobile app), so the
-- rule lives here, where all of them pass: a trigger writes one meeting_history row
-- per edit holding every tracked column that changed, with the old and new value.
-- The attendee list, the action items and the attached files are kept as short
-- normalised lists (names / titles), so saving a meeting that only gained a task id
-- on an action item writes nothing.
--
-- WHO: the transaction's app.user_id; none (a reminder scan, an import with no
-- signed-in person) is recorded with no person and shown as "System".
--
-- Meetings changed before this migration have no rows for those changes; the timeline
-- says so. Additive only. Rows go with their meeting when it is deleted.

CREATE TABLE IF NOT EXISTS meeting_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  meeting_id uuid NOT NULL REFERENCES review_meetings(id) ON DELETE CASCADE,
  actor_user_id uuid,
  event text NOT NULL CHECK (event IN ('created', 'updated')),
  -- { "<column>": { "from": <old>, "to": <new> }, ... }; empty for 'created'.
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meeting_history_meeting_idx ON meeting_history (tenant_id, meeting_id, at DESC);

ALTER TABLE meeting_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON meeting_history;
CREATE POLICY tenant_isolation ON meeting_history
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

CREATE OR REPLACE FUNCTION record_meeting_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid;
  o jsonb;
  n jsonb;
  k text;
  diff jsonb := '{}'::jsonb;
  a_from jsonb;
  a_to jsonb;
  tracked text[] := ARRAY[
    'subject', 'meeting_type', 'category', 'meeting_date', 'duration_minutes', 'meeting_mode',
    'location_or_link', 'status', 'outcome', 'outcome_notes', 'discussion_points', 'meeting_notes',
    'rm_id', 'investor_id', 'lead_id', 'family_id', 'with_name', 'next_review_date',
    'reschedule_reason', 'parent_meeting_id'
  ];
BEGIN
  -- Recording the history must never stop the meeting itself from being saved.
  BEGIN
    BEGIN
      actor := nullif(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN others THEN
      actor := NULL;
    END;

    IF TG_OP = 'INSERT' THEN
      INSERT INTO meeting_history (tenant_id, meeting_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, actor, 'created', '{}'::jsonb);
      RETURN NULL;
    END IF;

    o := to_jsonb(OLD);
    n := to_jsonb(NEW);
    FOREACH k IN ARRAY tracked LOOP
      IF o -> k IS DISTINCT FROM n -> k THEN
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      END IF;
    END LOOP;

    -- Attendees: who (name, and whether a team member / client / lead / guest).
    SELECT COALESCE(jsonb_agg(jsonb_build_object('name', e ->> 'name', 'kind', e ->> 'kind')), '[]'::jsonb)
      INTO a_from FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o -> 'attendees') = 'array' THEN o -> 'attendees' ELSE '[]'::jsonb END) e;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('name', e ->> 'name', 'kind', e ->> 'kind')), '[]'::jsonb)
      INTO a_to FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n -> 'attendees') = 'array' THEN n -> 'attendees' ELSE '[]'::jsonb END) e;
    IF a_from IS DISTINCT FROM a_to THEN
      diff := diff || jsonb_build_object('attendees', jsonb_build_object('from', a_from, 'to', a_to));
    END IF;

    -- Action items: title, owner, due date (not the task id the first save adds).
    SELECT COALESCE(jsonb_agg(jsonb_build_object('title', e ->> 'title', 'assigneeId', e ->> 'assigneeId', 'dueAt', e ->> 'dueAt')), '[]'::jsonb)
      INTO a_from FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o -> 'action_items') = 'array' THEN o -> 'action_items' ELSE '[]'::jsonb END) e;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('title', e ->> 'title', 'assigneeId', e ->> 'assigneeId', 'dueAt', e ->> 'dueAt')), '[]'::jsonb)
      INTO a_to FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n -> 'action_items') = 'array' THEN n -> 'action_items' ELSE '[]'::jsonb END) e;
    IF a_from IS DISTINCT FROM a_to THEN
      diff := diff || jsonb_build_object('action_items', jsonb_build_object('from', a_from, 'to', a_to));
    END IF;

    -- Attached files: by name.
    SELECT COALESCE(jsonb_agg(e ->> 'name'), '[]'::jsonb)
      INTO a_from FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o -> 'attachments') = 'array' THEN o -> 'attachments' ELSE '[]'::jsonb END) e;
    SELECT COALESCE(jsonb_agg(e ->> 'name'), '[]'::jsonb)
      INTO a_to FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n -> 'attachments') = 'array' THEN n -> 'attachments' ELSE '[]'::jsonb END) e;
    IF a_from IS DISTINCT FROM a_to THEN
      diff := diff || jsonb_build_object('attachments', jsonb_build_object('from', a_from, 'to', a_to));
    END IF;

    IF diff <> '{}'::jsonb THEN
      INSERT INTO meeting_history (tenant_id, meeting_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, actor, 'updated', diff);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_meeting_history failed for meeting %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS review_meetings_record_history ON review_meetings;
CREATE TRIGGER review_meetings_record_history
  AFTER INSERT OR UPDATE ON review_meetings
  FOR EACH ROW
  EXECUTE FUNCTION record_meeting_history();
