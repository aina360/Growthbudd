-- 0435 — We Care: a lead sits in its owner's branch (2026-12-30).
--
-- A branch head sees the leads of their branch (lib/leads/access.ts). A lead
-- was filed under the branch of whoever ENTERED it, so a lead the admin in
-- Anand entered or imported for the Ahmedabad branch head never showed to
-- that branch head, though they own it. Leads are written from many places
-- (the form, the import, the bulk change, the website form, WhatsApp), so the
-- rule lives here, where all of them pass:
--
--   leads_branch_follows_owner   BEFORE INSERT, or when the owner changes:
--       the lead takes the owner's branch. Only for a firm with the flag
--       leadBranchFollowsOwner; an owner with no branch changes nothing.
--
-- Then the flag is switched on for We Care Freedom Wealth and the leads
-- already on the wrong branch are moved, with each one's old branch kept in
-- the audit trail. A database without that firm changes nothing.

SELECT set_config('app.is_platform_admin', 'true', true);

CREATE OR REPLACE FUNCTION lead_branch_follows_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  owner_branch uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM subscriptions s
              WHERE s.tenant_id = NEW.tenant_id
                AND s.feature_flags_override ->> 'leadBranchFollowsOwner' = 'true') THEN
    SELECT u.branch_id INTO owner_branch FROM users u
     WHERE u.id = NEW.owner_id AND u.tenant_id = NEW.tenant_id;
    IF owner_branch IS NOT NULL THEN
      NEW.branch_id := owner_branch;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS leads_branch_follows_owner_insert ON leads;
CREATE TRIGGER leads_branch_follows_owner_insert
  BEFORE INSERT ON leads
  FOR EACH ROW
  WHEN (NEW.owner_id IS NOT NULL)
  EXECUTE FUNCTION lead_branch_follows_owner();

DROP TRIGGER IF EXISTS leads_branch_follows_owner_update ON leads;
CREATE TRIGGER leads_branch_follows_owner_update
  BEFORE UPDATE OF owner_id ON leads
  FOR EACH ROW
  WHEN (NEW.owner_id IS NOT NULL AND NEW.owner_id IS DISTINCT FROM OLD.owner_id)
  EXECUTE FUNCTION lead_branch_follows_owner();

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"leadBranchFollowsOwner": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'leadBranchFollowsOwner', 'false') <> 'true';

WITH wrong AS (
  SELECT l.id, l.tenant_id, l.branch_id AS old_branch, u.branch_id AS new_branch
    FROM leads l
    JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id
   WHERE l.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
     AND l.lost_reason IS DISTINCT FROM '__deleted__'
     AND u.branch_id IS NOT NULL
     AND l.branch_id IS DISTINCT FROM u.branch_id
), moved AS (
  UPDATE leads l SET branch_id = w.new_branch
    FROM wrong w
   WHERE l.id = w.id AND l.tenant_id = w.tenant_id
  RETURNING l.id, l.tenant_id, w.old_branch, w.new_branch
)
INSERT INTO audit_log (tenant_id, actor_type, action, entity_type, entity_id, before, after, reason)
SELECT tenant_id, 'system', 'lead.branch_from_owner', 'lead', id,
       jsonb_build_object('branchId', old_branch), jsonb_build_object('branchId', new_branch),
       'The lead takes its owner''s branch'
  FROM moved;
