-- Lead merges from Data Clean-up (2026-12-18), recorded so a merge made by mistake can be undone:
-- what the kept lead looked like before its blanks were filled, how each merged lead stood before it
-- was retired, and every row that was repointed (table, column, row id, the lead it pointed at).
-- Same idea as investor_merges (0202): an un-merge that guessed which rows moved would send back the
-- wrong ones, so only what was recorded goes back.
CREATE TABLE IF NOT EXISTS lead_merges (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kept_id        uuid NOT NULL,
  merged_ids     uuid[] NOT NULL,
  kept_before    jsonb NOT NULL DEFAULT '{}'::jsonb,  -- column -> value before the merge filled it
  merged_before  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- lead id -> {stage, stage_changed_at, lost_reason, lost_at}
  moved          jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{table, column, rows: [[row id, lead id], …]}]
  reversible     boolean NOT NULL DEFAULT true,
  merged_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  reversed_at    timestamptz,
  reversed_by    uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS lead_merges_recent_idx ON lead_merges (tenant_id, created_at DESC);

ALTER TABLE lead_merges ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_merges FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON lead_merges;
CREATE POLICY tenant_isolation ON lead_merges
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
