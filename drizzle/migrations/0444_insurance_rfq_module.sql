-- The RFQ module (2026-12-31, We Care): a request can be the renewal of a
-- policy, carries the day its comparison is due to the client and the day the
-- quotes run out, and remembers which reminders went. Settings: how many days
-- before expiry a renewal RFQ is raised by itself (0 = off, the default).
--
-- Everything sits behind the per-firm switch insuranceRfq (0443), which is on
-- for We Care alone. No other firm gets a row or a change here.

ALTER TABLE insurance_rfqs
  -- The policy this request renews, and the due date it was raised for: the
  -- same policy can be renewed again next year.
  ADD COLUMN IF NOT EXISTS renewal_of uuid REFERENCES insurance_policies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS renewal_due_on date,
  -- The policy that took over once the renewal was issued.
  ADD COLUMN IF NOT EXISTS renewed_policy_id uuid REFERENCES insurance_policies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS quote_due_on date,
  ADD COLUMN IF NOT EXISTS valid_till date,
  -- What each reminder last went out for (src/lib/insurance/rfq/scan.ts).
  ADD COLUMN IF NOT EXISTS alerts jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS insurance_rfqs_renewal_unique
  ON insurance_rfqs (tenant_id, renewal_of, renewal_due_on) WHERE renewal_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS insurance_rfq_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  renewal_days integer NOT NULL DEFAULT 0 CHECK (renewal_days BETWEEN 0 AND 120),
  last_run_at timestamptz,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE insurance_rfq_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_rfq_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_rfq_settings;
CREATE POLICY tenant_isolation ON insurance_rfq_settings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
