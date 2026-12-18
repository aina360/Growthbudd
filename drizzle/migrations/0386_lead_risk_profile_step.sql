-- 0386 — Lead journey: Risk Profile Done, between Meeting Done and Proposal
-- Sent (the firm's request of 2026-12-18: the proposal is built on the
-- client's risk profile, so the risk profile comes first).
--
--   Meeting Done → Risk Profile Done → Proposal Sent → Won
--
-- The code holds the step (src/lib/blueprints/lead_to_client.ts and
-- stage-actions.ts); this adds it to every firm's stored lead blueprint,
-- right after Meeting Done, with the moves the code defines
-- (LEAD_TO_CLIENT_TRANSITIONS):
--
--   Meeting Done      → Risk Profile Done  "Risk Profile Done"
--   Risk Profile Done → Proposal Sent      "Proposal Sent"
--   Risk Profile Done → Won Lead           "Qualified — Win"
--   Risk Profile Done → Not Qualified      "Not a Fit"
--   Risk Profile Done → Meeting Scheduled  "Schedule Follow-up Meeting"
--
-- Meeting Done → Proposal Sent stays (an insurance lead needs no risk
-- profile). Stages after Meeting Done move down one place so the order stays
-- a sequence. Left alone: a firm whose blueprint has no Meeting Done stage
-- (redesigned in the designer), and We Care Freedom Wealth, whose journey is
-- its own (wcfwLeadFlow, lib/blueprints/wcfw-flow.ts). Idempotent: a
-- blueprint that already has the stage is skipped. No lead moves: a lead whose
-- client has already submitted the questionnaire reaches the step from the
-- journey's "Risk Profile Already Done" button or its next submission.

WITH targets AS (
  SELECT d.id AS blueprint_id, md.stage_order AS after_order
    FROM blueprint_definitions d
    JOIN blueprint_stages md ON md.blueprint_id = d.id AND md.stage_key = 'meeting_done'
   WHERE d.module_name = 'leads'
     AND NOT EXISTS (SELECT 1 FROM blueprint_stages x WHERE x.blueprint_id = d.id AND x.stage_key = 'risk_profiled')
     AND NOT EXISTS (SELECT 1 FROM subscriptions sub
                      WHERE sub.tenant_id = d.tenant_id
                        AND sub.feature_flags_override ->> 'wcfwLeadFlow' = 'true')
)
UPDATE blueprint_stages s
   SET stage_order = s.stage_order + 1, updated_at = now()
  FROM targets t
 WHERE s.blueprint_id = t.blueprint_id AND s.stage_order > t.after_order;

INSERT INTO blueprint_stages (tenant_id, blueprint_id, stage_key, stage_name, description, stage_order,
                              owner_role, required_fields, sla_days, allowed_actions)
SELECT d.tenant_id, d.id, 'risk_profiled', 'Risk Profile Done',
       'The client has completed the risk profile questionnaire. Build the proposal on it.',
       md.stage_order + 1, 'sales', '[]'::jsonb, 2,
       '["create_proposal", "mark_won_lead", "mark_not_qualified"]'::jsonb
  FROM blueprint_definitions d
  JOIN blueprint_stages md ON md.blueprint_id = d.id AND md.stage_key = 'meeting_done'
 WHERE d.module_name = 'leads'
   AND NOT EXISTS (SELECT 1 FROM blueprint_stages x WHERE x.blueprint_id = d.id AND x.stage_key = 'risk_profiled')
   AND NOT EXISTS (SELECT 1 FROM subscriptions sub
                    WHERE sub.tenant_id = d.tenant_id
                      AND sub.feature_flags_override ->> 'wcfwLeadFlow' = 'true');

INSERT INTO blueprint_transitions (tenant_id, blueprint_id, from_stage_key, to_stage_key, transition_name)
SELECT s.tenant_id, s.blueprint_id, v.from_key, v.to_key, v.name
  FROM blueprint_stages s
  CROSS JOIN (VALUES
    ('meeting_done', 'risk_profiled', 'Risk Profile Done'),
    ('risk_profiled', 'proposal_sent', 'Proposal Sent'),
    ('risk_profiled', 'won_lead', 'Qualified — Win'),
    ('risk_profiled', 'not_qualified', 'Not a Fit'),
    ('risk_profiled', 'meeting_scheduled', 'Schedule Follow-up Meeting')
  ) AS v(from_key, to_key, name)
 WHERE s.stage_key = 'risk_profiled'
   AND EXISTS (SELECT 1 FROM blueprint_stages a WHERE a.blueprint_id = s.blueprint_id AND a.stage_key = v.from_key)
   AND EXISTS (SELECT 1 FROM blueprint_stages b WHERE b.blueprint_id = s.blueprint_id AND b.stage_key = v.to_key)
ON CONFLICT (blueprint_id, from_stage_key, to_stage_key) DO NOTHING;
