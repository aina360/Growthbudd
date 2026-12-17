-- NSE MF Invest, part 4 (code: src/lib/nse/):
--   * a cart: several purchases of one client paid together — NSE's
--     purchase_payment takes up to 50 order ids and answers with one basket;
--   * SIP changes: pause / resume (XSIP_PAUSE), annual top-up (SIP_TOPUP) and
--     a step-up set when the SIP is registered;
--   * tracking: SIP instalments (XSIP_INST_DUE_REPORT), units allotted
--     (ALLOTMENT_STATEMENT) and redemption pay-outs (REDEMPTION_PAYOUT_NON_DEMAT);
--   * signed forms sent to NSE (mandate scan, FATCA, account opening form,
--     cancelled cheque). The file itself is never kept — only what was sent.
-- Additive and idempotent.

-- Cart: the basket NSE gave the orders paid together.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS basket_ref text;

-- SIP changes. sip_changes holds { stepUp, topUp } as sent and as NSE answered.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS paused_from date;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS sip_changes jsonb;

-- SIP instalments, as NSE reports them.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS next_due_date date;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS instalments_paid integer;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS amount_paid numeric(18,2);
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS last_paid_date date;

-- Units allotted for a purchase / switch.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS allotted_units numeric(18,4);
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS allotted_nav numeric(18,4);
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS allotted_amount numeric(18,2);
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS allotted_on date;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS allotted_folio text;

-- Money paid out for a redemption.
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payout_amount numeric(18,2);
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payout_on date;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payout_status text;
ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS payout_mode text;

ALTER TABLE nse_orders ADD COLUMN IF NOT EXISTS tracked_at timestamptz;

CREATE INDEX IF NOT EXISTS nse_orders_basket_idx ON nse_orders (tenant_id, basket_ref) WHERE basket_ref IS NOT NULL;
-- Orders paid together share one callback token, so it can no longer be unique
-- (0356 made it so). Same name, now a plain index.
DROP INDEX IF EXISTS nse_orders_payment_token_idx;
CREATE INDEX IF NOT EXISTS nse_orders_payment_token_idx ON nse_orders (payment_token) WHERE payment_token IS NOT NULL;

-- Signed forms sent to NSE. No file, no account number: kind, reference, answer.
CREATE TABLE IF NOT EXISTS nse_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES investors(id) ON DELETE SET NULL,
  client_code text NOT NULL,
  kind text NOT NULL,
  -- mandate id (mandate scan), masked account (cheque), PAN's last 4 (FATCA), form type (AOF).
  reference text,
  file_name text NOT NULL,
  file_size integer,
  status text NOT NULL,
  remark text,
  uploaded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nse_documents_kind CHECK (kind IN ('mandate', 'fatca', 'aof', 'cheque')),
  CONSTRAINT nse_documents_status CHECK (status IN ('uploaded', 'failed'))
);
CREATE INDEX IF NOT EXISTS nse_documents_investor_idx ON nse_documents (tenant_id, investor_id, created_at);

ALTER TABLE nse_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE nse_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nse_documents;
CREATE POLICY tenant_isolation ON nse_documents
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
