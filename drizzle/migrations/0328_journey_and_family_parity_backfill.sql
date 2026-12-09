-- The rest of the 2026-12-08 side-effect audit's data (the code paths are fixed; see 0327).
--
-- 1. A lead whose journey is not at the stage the Leads board shows. Imports, macros, workflow rules and the lead
--    edit form wrote leads.stage without moving the journey, so the journey card and the board disagreed and the
--    next forward-only step could pull the board back. The board is the later truth (every journey move mirrors
--    onto leads.stage), so the journey is moved to it: the open stage-history row is closed and a "Data
--    correction" row opened. Only when that stage exists in the lead's blueprint; never a completed journey (it
--    is frozen) or a deleted lead. No automations run — this is SQL, not a transition.
-- 2. Families the RTA import made with no family code: each gets the firm's next FAM-#### in creation order. A
--    code in any other shape is left as it is.
-- 3. Families with no RM / branch / category / review frequency take them from their head, as a family made
--    from the New family form does. Only empty fields are filled.
-- 4. Members with no RM or no review frequency take the family's (and a next review date from it). A member whose
--    RM or cadence someone chose is
--    never changed.
--
-- Idempotent. These tables force row-level security and this runs across firms, so it sets the platform flag.
SELECT set_config('app.is_platform_admin', 'true', true);

WITH drift AS (
  SELECT lbi.id AS inst_id, lbi.tenant_id, lbi.lead_id, lbi.current_stage_key AS from_stage, l.stage AS to_stage
    FROM lead_blueprint_instances lbi
    JOIN leads l ON l.id = lbi.lead_id AND l.tenant_id = lbi.tenant_id
    JOIN blueprint_stages bs ON bs.blueprint_id = lbi.blueprint_id AND bs.stage_key = l.stage
   WHERE lbi.status <> 'completed'
     AND l.stage IS DISTINCT FROM lbi.current_stage_key
     AND COALESCE(l.lost_reason, '') <> '__deleted__'
),
closed AS (
  UPDATE lead_stage_history h
     SET exited_at = now(),
         duration_seconds = GREATEST(0, EXTRACT(EPOCH FROM (now() - h.entered_at)))::int,
         updated_at = now()
    FROM drift d
   WHERE h.instance_id = d.inst_id AND h.exited_at IS NULL
  RETURNING h.id
),
opened AS (
  INSERT INTO lead_stage_history (id, tenant_id, lead_id, instance_id, stage_key, entered_at, transition_name, remarks, created_at, updated_at)
  SELECT gen_random_uuid(), d.tenant_id, d.lead_id, d.inst_id, d.to_stage, now(), 'Data correction',
         'Journey brought in line with the lead''s stage (' || d.from_stage || ' to ' || d.to_stage || ')', now(), now()
    FROM drift d
  RETURNING id
)
UPDATE lead_blueprint_instances lbi
   SET current_stage_key = d.to_stage,
       stage_entered_at = now(),
       status = CASE
         WHEN d.to_stage IN ('add_in_review_sheet', 'insurance_policy_issued') THEN 'completed'
         WHEN d.to_stage IN ('not_qualified', 'insurance_lost') THEN 'lost'
         ELSE 'in_progress' END,
       completed_at = CASE WHEN d.to_stage IN ('add_in_review_sheet', 'insurance_policy_issued') THEN now() ELSE lbi.completed_at END,
       updated_at = now()
  FROM drift d
 WHERE lbi.id = d.inst_id;

WITH base AS (
  SELECT tenant_id, COALESCE(MAX(SUBSTRING(family_code FROM 5)::int), 0) AS n
    FROM families
   WHERE family_code ~* '^FAM-[0-9]{1,9}$'
   GROUP BY tenant_id
),
todo AS (
  SELECT f.id, f.tenant_id,
         ROW_NUMBER() OVER (PARTITION BY f.tenant_id ORDER BY f.created_at, f.id) AS k
    FROM families f
   WHERE f.family_code IS NULL OR btrim(f.family_code) = ''
)
UPDATE families f
   SET family_code = 'FAM-' || lpad((COALESCE(b.n, 0) + t.k)::text, 4, '0'),
       updated_at = now()
  FROM todo t
  LEFT JOIN base b ON b.tenant_id = t.tenant_id
 WHERE f.id = t.id;

UPDATE families f
   SET rm_id = COALESCE(f.rm_id, h.rm_id),
       branch_id = COALESCE(f.branch_id, h.branch_id),
       family_category = COALESCE(f.family_category, h.segment_tag),
       review_frequency = COALESCE(f.review_frequency, h.review_frequency),
       updated_at = now()
  FROM investors h
 WHERE h.id = f.primary_investor_id
   AND h.tenant_id = f.tenant_id
   AND ((f.rm_id IS NULL AND h.rm_id IS NOT NULL)
     OR (f.branch_id IS NULL AND h.branch_id IS NOT NULL)
     OR (f.family_category IS NULL AND h.segment_tag IS NOT NULL)
     OR (f.review_frequency IS NULL AND h.review_frequency IS NOT NULL));

UPDATE investors i
   SET rm_id = COALESCE(i.rm_id, f.rm_id),
       review_frequency = CASE
         WHEN i.review_frequency IS NULL AND i.review_frequency_days IS NULL THEN f.review_frequency
         ELSE i.review_frequency END,
       updated_at = now()
  FROM families f
 WHERE f.id = i.family_id
   AND f.tenant_id = i.tenant_id
   AND i.deleted_at IS NULL
   AND i.merged_into_id IS NULL
   AND ((i.rm_id IS NULL AND f.rm_id IS NOT NULL)
     OR (i.review_frequency IS NULL AND i.review_frequency_days IS NULL AND f.review_frequency IS NOT NULL));

-- A member who has just been given the family's review frequency gets its next review date (the rule of 0327).
UPDATE investors i
   SET next_review_at = COALESCE(i.last_review_at, i.onboarded_at::timestamptz, i.created_at) + CASE
         WHEN i.review_frequency_days > 0 THEN make_interval(days => i.review_frequency_days)
         WHEN i.review_frequency = 'monthly' THEN interval '1 month'
         WHEN i.review_frequency = 'quarterly' THEN interval '3 months'
         WHEN i.review_frequency = 'half_yearly' THEN interval '6 months'
         ELSE interval '12 months'
       END,
       updated_at = now()
 WHERE i.next_review_at IS NULL
   AND (i.review_frequency_days > 0 OR i.review_frequency IN ('monthly', 'quarterly', 'half_yearly', 'annual'))
   AND i.deleted_at IS NULL
   AND i.merged_into_id IS NULL
   AND COALESCE(i.status, 'active') NOT IN ('closed', 'exited');
