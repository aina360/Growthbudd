-- NSE MF Invest, part 3 (code: src/lib/nse/):
--   * linking the client codes a firm already has on NSE to its CRM clients in
--     one pass (lib/nse/ucc-scan.ts): NSE's client list is read a week at a
--     time into nse_ucc_candidates, matched by PAN, and an owner links them;
--   * one-off reminder events for orders the client has not authorised or paid
--     (lib/nse/reminders.ts), which the NSE automation recipes listen to.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS nse_ucc_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  client_code text NOT NULL,
  pan text,
  name text,
  tax_status text,
  holding text,
  client_type text,
  -- The week of NSE's client list the code was read from (its registration week).
  seen_week date,
  status text NOT NULL DEFAULT 'pending',
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  linked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  linked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nse_ucc_candidates_status CHECK (status IN ('pending', 'linked', 'dismissed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS nse_ucc_candidates_code_uq ON nse_ucc_candidates (tenant_id, client_code);
CREATE INDEX IF NOT EXISTS nse_ucc_candidates_pan_idx ON nse_ucc_candidates (tenant_id, pan);

ALTER TABLE nse_ucc_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_ucc_candidates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_ucc_candidates;
CREATE POLICY tenant_isolation ON nse_ucc_candidates
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

-- When the "not authorised" / "not paid" reminder event went out, so it goes once.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS auth_reminder_at timestamptz;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_reminder_at timestamptz;
