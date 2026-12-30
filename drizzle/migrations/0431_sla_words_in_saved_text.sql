-- SLA was removed from the CRM (the firm's request, 2026-12-29). This changes the
-- word where it was SAVED: the Operations Dashboard's description, the copies of
-- the ready-made automations firms already installed, the recipe library and one
-- help guide. Wording only: no rule, date, status or number changes, and nothing
-- a firm wrote itself is touched. Past notifications and history keep their text.
--
-- These tables force row-level security, so it runs with the platform flag the
-- tenant_isolation policy honours. Local to this file's transaction. Idempotent.
SELECT set_config('app.is_platform_admin', 'true', true);
SET LOCAL statement_timeout = '120s';

UPDATE dashboards
   SET description = 'Pending work across the team: the queue, overdue work, team load, rejections and compliance.'
 WHERE is_system AND system_key = 'operations' AND description LIKE '%SLA%';

CREATE TEMP TABLE sla_words (ord int, old text, new text) ON COMMIT DROP;
INSERT INTO sla_words VALUES
  (1,  'by RM, SLA-at-risk count, overdue count, and week', 'by RM, due in the next 24 hours, overdue, and week'),
  (2,  'SLA-at-risk count', 'tasks due in the next 24 hours'),
  (3,  'SLA-at-risk', 'due in the next 24 hours'),
  (4,  'Complaint SLA breach escalation', 'Overdue complaint escalation'),
  (5,  'When a complaint''s SLA due is within 24h and not resolved, alert compliance. If breached, alert owner.',
       'When a complaint is due within 24 hours and not resolved, alert compliance. Once its date has passed, alert the owner.'),
  (6,  'Complaint SLA at risk:', 'Complaint due soon:'),
  (7,  'Complaint SLA BREACHED:', 'Complaint overdue:'),
  (8,  'TAT breached. Original SLA: ', 'Not closed by '),
  (9,  'create an ops task with 7-day SLA.', 'create an ops task due in 7 days.'),
  (10, 'create handover task (7d SLA)', 'create handover task (7 days)');

DO $$
DECLARE w record;
BEGIN
  FOR w IN SELECT old, new FROM sla_words ORDER BY ord LOOP
    UPDATE workflows SET name = replace(name, w.old, w.new), description = replace(description, w.old, w.new)
     WHERE recipe_key IS NOT NULL AND (name LIKE '%' || w.old || '%' OR description LIKE '%' || w.old || '%');
    UPDATE workflow_versions v SET graph = replace(v.graph::text, w.old, w.new)::jsonb
      FROM workflows f
     WHERE f.id = v.workflow_id AND f.recipe_key IS NOT NULL AND v.graph::text LIKE '%' || w.old || '%';
    UPDATE recipes SET name = replace(name, w.old, w.new), description = replace(description, w.old, w.new),
                       graph = replace(graph::text, w.old, w.new)::jsonb
     WHERE name LIKE '%' || w.old || '%' OR description LIKE '%' || w.old || '%' OR graph::text LIKE '%' || w.old || '%';
  END LOOP;
END $$;

UPDATE kb_articles
   SET solution_md = replace(solution_md, '**SLA breached (>2d)**', '**Pending over 2 days**')
 WHERE solution_md LIKE '%**SLA breached (>2d)**%';
