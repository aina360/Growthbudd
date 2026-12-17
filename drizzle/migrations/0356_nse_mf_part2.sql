-- NSE MF Invest, part 2 (code: src/lib/nse/):
--   * switch orders and STP / SWP registrations beside purchase, redemption
--     and XSIP;
--   * paying a purchase through NSE (UPI, net banking, mandate, NEFT/RTGS,
--     cheque) and following the payment;
--   * registering a client's UCC on NSE (CLIENTCOMMON183) and filing FATCA;
--   * the business-entry draft an accepted order creates, and when the
--     authorisation link was last sent to the client.
-- Additive only: the old build keeps working against it.

ALTER TABLE nse_orders DROP CONSTRAINT IF EXISTS nse_orders_kind;
ALTER TABLE nse_orders ADD CONSTRAINT nse_orders_kind
  CHECK (kind IN ('purchase', 'redemption', 'xsip', 'switch', 'stp', 'swp'));

ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS to_scheme_code text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS to_scheme_name text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_mode text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_status text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_ref text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_link text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_remark text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_requested_at timestamptz;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;
-- The secret in the callback URL NSE posts payment news to. The callback only
-- makes us ASK NSE again; its body is never trusted.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payment_token text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS business_entry_id uuid;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS link_sent_at timestamptz;

ALTER TABLE nse_orders DROP CONSTRAINT IF EXISTS nse_orders_payment_status;
ALTER TABLE nse_orders ADD CONSTRAINT nse_orders_payment_status
  CHECK (payment_status IS NULL OR payment_status IN ('requested', 'pending', 'paid', 'failed'));

CREATE UNIQUE INDEX IF NOT EXISTS nse_orders_payment_token_idx ON nse_orders (payment_token)
  WHERE payment_token IS NOT NULL;

-- One row per attempt to register a client on NSE. Bank account numbers are
-- masked in `request` before it is stored.
CREATE TABLE IF NOT EXISTS nse_ucc_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  client_code text NOT NULL,
  status text NOT NULL DEFAULT 'submitting',
  remark text,
  fatca_status text,
  fatca_remark text,
  auth_link text,
  request jsonb,
  response jsonb,
  fatca_response jsonb,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nse_ucc_registrations_status CHECK (status IN ('submitting', 'unknown', 'failed', 'registered')),
  CONSTRAINT nse_ucc_registrations_fatca CHECK (fatca_status IS NULL OR fatca_status IN ('not_sent', 'failed', 'filed'))
);
CREATE INDEX IF NOT EXISTS nse_ucc_registrations_investor_idx
  ON nse_ucc_registrations (tenant_id, investor_id, created_at DESC);

ALTER TABLE nse_ucc_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_ucc_registrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_ucc_registrations;
CREATE POLICY tenant_isolation ON nse_ucc_registrations
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
