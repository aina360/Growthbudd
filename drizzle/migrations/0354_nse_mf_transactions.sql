-- NSE MF Invest (NMF II) for every firm: each firm connects its OWN NSE API
-- user (Settings → Integrations, tenant_integrations provider "nse_mf", which
-- already carries the KYC check) and can then, from the client page:
--   * link the client's NSE UCC (found on NSE by PAN, or typed),
--   * register a NACH / eNACH mandate and follow it to APPROVED,
--   * place purchase / redemption orders and XSIP registrations,
--   * cancel them, fetch the client's authorisation link, resend it.
-- Status comes back from NSE's own reports (ORDER_STATUS, MANDATE_STATUS) on
-- demand and through the day. Code: src/lib/nse/.

-- The client's Unique Client Code on NSE MF Invest. Not the MFU CAN, which
-- nse_can_code holds despite its name.
ALTER TABLE investors ADD COLUMN IF NOT EXISTS nse_ucc_code text;
CREATE INDEX IF NOT EXISTS investors_nse_ucc_idx ON investors (tenant_id, nse_ucc_code)
  WHERE nse_ucc_code IS NOT NULL;

-- NSE's scheme master (MASTER_DOWNLOAD, file SCH), per firm: an AMC is open to
-- a member only when NSE has mapped it to that member, so one firm's list is
-- not another's. Refreshed daily for every connected firm and by hand.
CREATE TABLE IF NOT EXISTS nse_schemes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  scheme_code text NOT NULL,
  scheme_name text NOT NULL,
  amc_code text,
  isin text,
  purchase_allowed boolean NOT NULL DEFAULT true,
  redemption_allowed boolean NOT NULL DEFAULT true,
  sip_allowed boolean NOT NULL DEFAULT false,
  min_purchase numeric(18, 2),
  additional_min_purchase numeric(18, 2),
  max_purchase numeric(18, 2),
  purchase_multiple numeric(18, 2),
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nse_schemes_code_idx ON nse_schemes (tenant_id, scheme_code);
CREATE INDEX IF NOT EXISTS nse_schemes_isin_idx ON nse_schemes (tenant_id, isin);

-- A mandate registered on NSE for a client. The full account number goes to
-- NSE once and is never stored: only its last four digits are kept.
CREATE TABLE IF NOT EXISTS nse_mandates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  client_code text NOT NULL,
  member_mandate_no text NOT NULL,
  mandate_id text,
  mandate_type text NOT NULL,
  amount numeric(18, 2) NOT NULL,
  account_masked text,
  account_type text,
  ifsc text,
  bank_name text,
  start_date date,
  end_date date,
  status text NOT NULL DEFAULT 'submitting',
  exchange_status text,
  umrn text,
  remark text,
  last_synced_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nse_mandates_type CHECK (mandate_type IN ('X', 'E')),
  CONSTRAINT nse_mandates_status CHECK (status IN ('submitting', 'unknown', 'failed', 'pending', 'approved', 'rejected', 'cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS nse_mandates_member_no_idx ON nse_mandates (tenant_id, member_mandate_no);
CREATE INDEX IF NOT EXISTS nse_mandates_investor_idx ON nse_mandates (tenant_id, investor_id);

-- An order or registration sent to NSE. member_unique_id is OUR reference,
-- unique per firm, sent with every request: when a call times out, the order
-- is found again in NSE's report by it, so a retry never places it twice.
CREATE TABLE IF NOT EXISTS nse_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  kind text NOT NULL,
  client_code text NOT NULL,
  scheme_code text,
  scheme_name text,
  amc_code text,
  buy_sell_type text,
  amount numeric(18, 2),
  units numeric(18, 3),
  all_units boolean NOT NULL DEFAULT false,
  folio_no text,
  demat_physical text NOT NULL DEFAULT 'P',
  frequency text,
  start_date date,
  installments integer,
  mandate_id text,
  first_order_today boolean NOT NULL DEFAULT false,
  euin text,
  member_unique_id text NOT NULL,
  exchange_ref text,
  status text NOT NULL DEFAULT 'submitting',
  exchange_status text,
  exchange_remark text,
  error text,
  auth_link text,
  request jsonb,
  response jsonb,
  placed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  placed_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nse_orders_kind CHECK (kind IN ('purchase', 'redemption', 'xsip')),
  CONSTRAINT nse_orders_status CHECK (status IN ('submitting', 'unknown', 'rejected', 'placed', 'accepted', 'invalid', 'cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS nse_orders_member_uid_idx ON nse_orders (tenant_id, member_unique_id);
CREATE INDEX IF NOT EXISTS nse_orders_investor_idx ON nse_orders (tenant_id, investor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS nse_orders_open_idx ON nse_orders (tenant_id, status)
  WHERE status IN ('submitting', 'unknown', 'placed');

ALTER TABLE nse_schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_schemes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_schemes;
CREATE POLICY tenant_isolation ON nse_schemes
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

ALTER TABLE nse_mandates ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_mandates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_mandates;
CREATE POLICY tenant_isolation ON nse_mandates
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

ALTER TABLE nse_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_orders;
CREATE POLICY tenant_isolation ON nse_orders
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
