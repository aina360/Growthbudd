-- NSE MF Invest, brought up to NSE's protocol v1.9.8 (code: src/lib/nse/):
--   * where each order stands on NSE (authorisation per holder, payment,
--     refund), read from ORDER_LIFECYCLE;
--   * a SIP whose amount was changed (XSIP_MOD) keeps its history in
--     nse_orders.sip_changes, so nothing new is needed for it;
--   * each scheme's SIP rules (dates, minimum, multiple, instalments), from
--     NSE's SIP scheme master;
--   * whether a client's UCC can transact at all (authorised, KYC, FATCA,
--     bank verified), from CLIENT_DETAIL_REPORT.
-- Additive and idempotent.

ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS lifecycle jsonb;

ALTER TABLE nse_schemes ADD COLUMN IF NOT EXISTS sip_rules jsonb;

-- One row per client code. Bank account numbers are masked before they are written.
CREATE TABLE IF NOT EXISTS nse_client_status (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  client_code text NOT NULL,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  ucc_status text,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nse_client_status_code_uq ON nse_client_status (tenant_id, client_code);
CREATE INDEX IF NOT EXISTS nse_client_status_investor_idx ON nse_client_status (tenant_id, investor_id);

ALTER TABLE nse_client_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_client_status FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_client_status;
CREATE POLICY tenant_isolation ON nse_client_status
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
