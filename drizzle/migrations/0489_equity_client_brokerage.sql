-- Equity desk: brokerage client by client, from the broker's own report (2027-01-01).
-- One row per client code, trading day and segment. A day in a new report replaces
-- that day's rows, so the same file twice, or a corrected one, never doubles.
CREATE TABLE IF NOT EXISTS equity_brokerage_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  broker text NOT NULL,
  file_name text NOT NULL,
  from_date date NOT NULL,
  to_date date NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS equity_brokerage_imports_tenant_idx ON equity_brokerage_imports (tenant_id, created_at);

CREATE TABLE IF NOT EXISTS equity_client_brokerage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  import_id uuid NOT NULL REFERENCES equity_brokerage_imports(id) ON DELETE CASCADE,
  broker text NOT NULL,
  trade_date date NOT NULL,
  client_code text NOT NULL,
  partner_code text NOT NULL DEFAULT '',
  segment text NOT NULL,
  brokerage numeric(18, 2) NOT NULL DEFAULT 0,
  turnover numeric(20, 2) NOT NULL DEFAULT 0,
  delivery_brokerage numeric(18, 2) NOT NULL DEFAULT 0,
  intraday_brokerage numeric(18, 2) NOT NULL DEFAULT 0,
  online_brokerage numeric(18, 2) NOT NULL DEFAULT 0,
  offline_brokerage numeric(18, 2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS equity_client_brokerage_uq
  ON equity_client_brokerage (tenant_id, broker, trade_date, client_code, segment, partner_code);
CREATE INDEX IF NOT EXISTS equity_client_brokerage_import_idx ON equity_client_brokerage (import_id);

-- A broker's client code whose DMAT account is not on the desk, and whose it is.
CREATE TABLE IF NOT EXISTS equity_client_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  broker text NOT NULL,
  client_code text NOT NULL,
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS equity_client_codes_uq ON equity_client_codes (tenant_id, broker, client_code);

-- Set on a trading day the report added; cleared when someone corrects it by hand.
ALTER TABLE equity_brokerage_days ADD COLUMN IF NOT EXISTS import_id uuid REFERENCES equity_brokerage_imports(id) ON DELETE SET NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['equity_brokerage_imports', 'equity_client_brokerage', 'equity_client_codes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')$p$, t);
  END LOOP;
END $$;
