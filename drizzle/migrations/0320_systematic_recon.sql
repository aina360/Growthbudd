-- 0320 — SIP / STP / SWP reconciliation (Investment Options, 2026-12-07).
--
-- Replaces the team's monthly COMPARE SIP / COMPARE STP / SWP sheets
-- (Reports → SIP / STP / SWP reconciliation, lib/reports/systematic-recon.ts).
-- The figures come from the registrar's ledger; this table keeps only what the
-- team records against a row: the action, a remark, and the follow-up task.
--
-- Per-firm flag systematicRecon, for Investment Options only. Additive.

CREATE TABLE IF NOT EXISTS systematic_recon_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  month date NOT NULL,
  row_key text NOT NULL,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  action text,
  remark text,
  task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  updated_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS systematic_recon_notes_row_unique ON systematic_recon_notes (tenant_id, month, row_key);
CREATE INDEX IF NOT EXISTS systematic_recon_notes_month_idx ON systematic_recon_notes (tenant_id, month);

ALTER TABLE systematic_recon_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE systematic_recon_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON systematic_recon_notes;
CREATE POLICY tenant_isolation ON systematic_recon_notes
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"systematicRecon": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
