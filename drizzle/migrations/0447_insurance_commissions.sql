-- 0447 — Insurance commission: payin and payout per policy (2026-12-31).
--
-- The commission flow of We Care's old insurance CRM, on the Insurance
-- Commission page they already have (lib/insurance/commission):
--   insurance_commissions        one commission on one policy: what the insurer
--                                pays the firm (payin) or what the firm pays an
--                                associate or agency (payout), from Pending to
--                                Received / Paid.
--   insurance_commission_rates   the agreed rates a policy's commission is made
--                                from when the policy is issued or renewed.
-- insurance_commission_entries (0145), the receipts list other firms use, is
-- untouched.
--
-- A per-firm switch (feature flag insuranceCommissionFlow); on here for We Care
-- alone, by tenant id. Idempotent. Loads no data.

CREATE TABLE IF NOT EXISTS insurance_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  -- The policy decides the client, the line and who may see the commission.
  policy_id uuid REFERENCES insurance_policies(id) ON DELETE SET NULL,
  -- As on the policy when the commission was made; read when the policy is gone.
  policy_number text,
  insurer text,
  -- Who pays (the insurer) or who is paid (the associate / agency).
  party text,
  base_premium numeric(16,2) NOT NULL DEFAULT 0,
  rate numeric(7,4) NOT NULL DEFAULT 0,
  -- Expected. Negative = a clawback after a cancelled policy.
  amount numeric(16,2) NOT NULL DEFAULT 0,
  -- What actually came in or went out; set only once received / paid.
  received_amount numeric(16,2),
  gst_amount numeric(16,2) NOT NULL DEFAULT 0,
  tds_amount numeric(16,2) NOT NULL DEFAULT 0,
  entry_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  due_on date,
  settled_on date,
  reference text,
  statement_ref text,
  -- first_year | trail_renewal | override | bonus | reward | other
  commission_for text,
  period_label text,
  remarks text,
  -- Made from an agreed rate, for the policy term starting on term_start.
  auto_made boolean NOT NULL DEFAULT false,
  term_start date,
  is_clawback boolean NOT NULL DEFAULT false,
  -- Cancelled because its policy was: comes back if the policy does.
  cancelled_with_policy boolean NOT NULL DEFAULT false,
  overdue_alerted_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_commissions_kind CHECK (kind IN ('payin', 'payout')),
  CONSTRAINT insurance_commissions_status CHECK (
    status IN ('pending', 'cancelled')
    OR (kind = 'payin' AND status = 'received')
    OR (kind = 'payout' AND status = 'paid'))
);
CREATE INDEX IF NOT EXISTS insurance_commissions_list_idx ON insurance_commissions (tenant_id, entry_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS insurance_commissions_policy_idx ON insurance_commissions (tenant_id, policy_id);
CREATE INDEX IF NOT EXISTS insurance_commissions_due_idx ON insurance_commissions (tenant_id, due_on) WHERE status = 'pending';
-- One automatic commission per kind and policy term, however often it is asked for.
CREATE UNIQUE INDEX IF NOT EXISTS insurance_commissions_auto_unique
  ON insurance_commissions (tenant_id, policy_id, kind, term_start) WHERE auto_made;

CREATE TABLE IF NOT EXISTS insurance_commission_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL,
  -- NULL = any.
  insurer text,
  product text,
  -- The associate or agency a payout rate is for.
  party text,
  -- new | renewal; NULL = both.
  nature text,
  rate numeric(7,4) NOT NULL,
  -- Worked on the own-damage premium instead of the net premium.
  on_od boolean NOT NULL DEFAULT false,
  due_days integer NOT NULL DEFAULT 30,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_commission_rates_kind CHECK (kind IN ('payin', 'payout')),
  CONSTRAINT insurance_commission_rates_nature CHECK (nature IN ('new', 'renewal')),
  CONSTRAINT insurance_commission_rates_rate CHECK (rate > 0 AND rate <= 100),
  CONSTRAINT insurance_commission_rates_due CHECK (due_days BETWEEN 0 AND 365),
  CONSTRAINT insurance_commission_rates_party CHECK (kind = 'payin' OR party IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_commission_rates_unique ON insurance_commission_rates
  (tenant_id, kind, lower(COALESCE(insurer, '')), lower(COALESCE(product, '')), lower(COALESCE(party, '')), COALESCE(nature, ''));

ALTER TABLE insurance_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_commissions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_commissions;
CREATE POLICY tenant_isolation ON insurance_commissions
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_commission_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_commission_rates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_commission_rates;
CREATE POLICY tenant_isolation ON insurance_commission_rates
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceCommissionFlow": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insuranceCommissionFlow', 'false') <> 'true';
