-- The claim process (2026-12-31, We Care): the route a hospital claim takes,
-- its steps, papers, queries and bills, and whose turn it is until when
-- (insurance_claim_process, one row per claim); the firm's reply times and who
-- checks a file (insurance_claim_settings); each insurer's claims email, own
-- reply times and blank claim form (insurance_claim_insurers).
-- src/lib/insurance/claim-process. insurance_claims itself is not changed.
--
-- A per-firm switch (feature flag insuranceClaimProcess); on here for We Care alone.

CREATE TABLE IF NOT EXISTS insurance_claim_process (
  claim_id uuid PRIMARY KEY REFERENCES insurance_claims(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  route text NOT NULL CHECK (route IN ('cashless', 'reimbursement', 'pre_post')),
  process jsonb NOT NULL DEFAULT '{}'::jsonb,
  waiting_on text NOT NULL DEFAULT '' CHECK (waiting_on IN ('us', 'insurer', 'client', '')),
  clock_kind text NOT NULL DEFAULT '',
  clock_since timestamptz,
  clock_due timestamptz,
  alerts jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS insurance_claim_process_queue ON insurance_claim_process (tenant_id, waiting_on, clock_due);

CREATE TABLE IF NOT EXISTS insurance_claim_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  times jsonb NOT NULL DEFAULT '{}'::jsonb,
  need_check boolean NOT NULL DEFAULT true,
  checkers uuid[] NOT NULL DEFAULT '{}'::uuid[],
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS insurance_claim_insurers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  insurer text NOT NULL,
  insurer_key text NOT NULL,
  claim_email text,
  phone text,
  times jsonb NOT NULL DEFAULT '{}'::jsonb,
  form_name text,
  form_key text,
  form_type text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_claim_insurers_unique ON insurance_claim_insurers (tenant_id, insurer_key);

ALTER TABLE insurance_claim_process ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_claim_process FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_claim_process;
CREATE POLICY tenant_isolation ON insurance_claim_process
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_claim_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_claim_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_claim_settings;
CREATE POLICY tenant_isolation ON insurance_claim_settings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_claim_insurers ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_claim_insurers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_claim_insurers;
CREATE POLICY tenant_isolation ON insurance_claim_insurers
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);
UPDATE subscriptions SET feature_flags_override = coalesce(feature_flags_override, '{}'::jsonb) || '{"insuranceClaimProcess": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
