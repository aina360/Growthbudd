-- 0312 — An opportunity's history: when it was opened and by whom, and every change
-- to it field by field. The opportunity page's "View Timeline" button reads it, the
-- same as the task Timeline (0284).
--
-- An opportunity is changed from many places (its page, the journey steps, Later,
-- a proposal, a meeting marked completed, a fixed deposit booked), so the rule
-- lives here, where all of them pass: a trigger writes one opportunity_history row
-- per edit holding every tracked column that changed, with the old and new value.
-- What each journey step recorded (step_details) is kept per stage key.
--
-- Not tracked here, because they already have their own record and the timeline
-- reads them there: stage moves (blueprint_stage_history) and the opportunity's
-- tasks (task_history).
--
-- WHO: the transaction's app.user_id; none (a client accepting a proposal, a
-- scanner) is recorded with no person and shown as "System".
--
-- Opportunities changed before this migration have no rows for those changes; the
-- timeline says so. Additive only. Rows go with their opportunity when it is deleted.

CREATE TABLE IF NOT EXISTS opportunity_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  opportunity_id uuid NOT NULL REFERENCES client_opportunities(id) ON DELETE CASCADE,
  actor_user_id uuid,
  event text NOT NULL CHECK (event IN ('created', 'updated')),
  -- { "<column>": { "from": <old>, "to": <new> }, ... }; empty for 'created'.
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS opportunity_history_opp_idx ON opportunity_history (tenant_id, opportunity_id, at DESC);

ALTER TABLE opportunity_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE opportunity_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON opportunity_history;
CREATE POLICY tenant_isolation ON opportunity_history
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

CREATE OR REPLACE FUNCTION record_opportunity_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid;
  o jsonb;
  n jsonb;
  k text;
  diff jsonb := '{}'::jsonb;
  steps_from jsonb := '{}'::jsonb;
  steps_to jsonb := '{}'::jsonb;
  tracked text[] := ARRAY[
    'status', 'expected_value', 'investment_mode', 'owner_id', 'co_owner_id', 'notes',
    'needs_analysis', 'lost_reason', 'revisit_on', 'parked_at', 'parked_reason', 'meeting_id'
  ];
BEGIN
  -- Recording the history must never stop the opportunity itself from being saved.
  BEGIN
    BEGIN
      actor := nullif(current_setting('app.user_id', true), '')::uuid;
    EXCEPTION WHEN others THEN
      actor := NULL;
    END;

    IF TG_OP = 'INSERT' THEN
      INSERT INTO opportunity_history (tenant_id, opportunity_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, COALESCE(actor, NEW.created_by), 'created', '{}'::jsonb);
      RETURN NULL;
    END IF;

    o := to_jsonb(OLD);
    n := to_jsonb(NEW);
    FOREACH k IN ARRAY tracked LOOP
      IF o -> k IS DISTINCT FROM n -> k THEN
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      END IF;
    END LOOP;

    IF o -> 'step_details' IS DISTINCT FROM n -> 'step_details' THEN
      FOR k IN SELECT jsonb_object_keys(COALESCE(NEW.step_details, '{}'::jsonb)) LOOP
        IF k <> '_journey' AND (OLD.step_details -> k) IS DISTINCT FROM (NEW.step_details -> k) THEN
          steps_from := steps_from || jsonb_build_object(k, OLD.step_details -> k);
          steps_to := steps_to || jsonb_build_object(k, NEW.step_details -> k);
        END IF;
      END LOOP;
      IF steps_to <> '{}'::jsonb THEN
        diff := diff || jsonb_build_object('step_details', jsonb_build_object('from', steps_from, 'to', steps_to));
      END IF;
    END IF;

    IF diff <> '{}'::jsonb THEN
      INSERT INTO opportunity_history (tenant_id, opportunity_id, actor_user_id, event, changes)
      VALUES (NEW.tenant_id, NEW.id, actor, 'updated', diff);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_opportunity_history failed for opportunity %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS client_opportunities_record_history ON client_opportunities;
CREATE TRIGGER client_opportunities_record_history
  AFTER INSERT OR UPDATE ON client_opportunities
  FOR EACH ROW
  EXECUTE FUNCTION record_opportunity_history();
