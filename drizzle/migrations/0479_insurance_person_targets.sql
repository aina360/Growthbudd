-- Insurance targets per person and month, and who may open which insurance
-- report (2026-12-31, moved from the WCA CRM).
--
-- insurance_person_targets: a month's own premium and policy target. A person
-- with no premium figure for the month keeps a twelfth of the yearly
-- "Insurance business" target (kra_targets).
CREATE TABLE IF NOT EXISTS insurance_person_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  -- The first of the month.
  month date NOT NULL,
  premium numeric(16,2),
  policies integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_person_targets_month CHECK (extract(day FROM month) = 1),
  CONSTRAINT insurance_person_targets_amounts CHECK ((premium IS NULL OR premium >= 0) AND (policies IS NULL OR policies >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_person_targets_unique ON insurance_person_targets (tenant_id, user_id, month);

-- insurance_report_access: a report kept to the people named. No row means
-- everyone who has Insurance Reports; the owner always opens every report.
-- The key "export" is the right to download or print them.
CREATE TABLE IF NOT EXISTS insurance_report_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  report_key text NOT NULL,
  user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_report_access_unique ON insurance_report_access (tenant_id, report_key);

ALTER TABLE insurance_person_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_person_targets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_person_targets;
CREATE POLICY tenant_isolation ON insurance_person_targets
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_report_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_report_access FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_report_access;
CREATE POLICY tenant_isolation ON insurance_report_access
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
