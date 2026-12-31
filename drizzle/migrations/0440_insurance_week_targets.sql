-- Weekly premium targets for the insurance Weekly Meeting report (2026-12-31,
-- moved from the WCA CRM). One row per week and report row ("health_new",
-- "motor_renewal"). A week without its own target uses the latest earlier one;
-- a null target ends the one before it. 0439 is taken on another branch.

CREATE TABLE IF NOT EXISTS insurance_week_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  -- The Monday.
  week_start date NOT NULL,
  row_key text NOT NULL,
  target numeric(16,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_week_targets_monday CHECK (extract(isodow FROM week_start) = 1),
  CONSTRAINT insurance_week_targets_amount CHECK (target IS NULL OR target >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_week_targets_unique ON insurance_week_targets (tenant_id, row_key, week_start);

ALTER TABLE insurance_week_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_week_targets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_week_targets;
CREATE POLICY tenant_isolation ON insurance_week_targets
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
