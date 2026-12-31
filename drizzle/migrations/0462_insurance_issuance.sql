-- From an approved quote to the policy (2026-12-31, We Care): the versions of a
-- quotation (insurance_quotation_versions); the private form the client fills
-- after choosing a quote (insurance_client_forms); how far the proposal,
-- payment, medical, underwriting and policy have come (insurance_issuance, one
-- row per opportunity); and the firm's own choices and changes to the forms
-- (insurance_issuance_settings). src/lib/insurance/issuance.
--
-- A per-firm switch (feature flag insuranceIssuance); on here for We Care alone.

CREATE TABLE IF NOT EXISTS insurance_quotation_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  opportunity_id uuid NOT NULL REFERENCES client_opportunities(id) ON DELETE CASCADE,
  version integer NOT NULL,
  status text NOT NULL CHECK (status IN ('superseded', 'rejected')),
  quotes jsonb NOT NULL DEFAULT '[]'::jsonb,
  shared_on date,
  valid_till date,
  reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_quotation_versions_unique ON insurance_quotation_versions (tenant_id, opportunity_id, version);

CREATE TABLE IF NOT EXISTS insurance_client_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  opportunity_id uuid NOT NULL REFERENCES client_opportunities(id) ON DELETE CASCADE,
  form_key text NOT NULL,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'sent', 'opened', 'submitted', 'reviewed', 'cancelled')),
  token_hash text NOT NULL,
  token_enc text NOT NULL,
  expires_at timestamptz NOT NULL,
  sent_at timestamptz,
  sent_to text,
  opened_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES users(id),
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  conflicts jsonb NOT NULL DEFAULT '[]'::jsonb,
  files jsonb NOT NULL DEFAULT '[]'::jsonb,
  reminded_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_client_forms_token ON insurance_client_forms (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_client_forms_live ON insurance_client_forms (tenant_id, opportunity_id) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS insurance_issuance (
  opportunity_id uuid PRIMARY KEY REFERENCES client_opportunities(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  process jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_step text NOT NULL DEFAULT '',
  waiting_on text NOT NULL DEFAULT '' CHECK (waiting_on IN ('us', 'insurer', 'client', '')),
  waiting_since timestamptz,
  alerts jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirm_hash text,
  confirm_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS insurance_issuance_queue ON insurance_issuance (tenant_id, waiting_on, waiting_since);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_issuance_confirm ON insurance_issuance (confirm_hash) WHERE confirm_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS insurance_issuance_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- On from this time (never for a quote approved before it); null = off.
  auto_form_since timestamptz,
  auto_insurer_since timestamptz,
  link_days integer NOT NULL DEFAULT 30 CHECK (link_days BETWEEN 3 AND 90),
  forms jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE insurance_quotation_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_quotation_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_quotation_versions;
CREATE POLICY tenant_isolation ON insurance_quotation_versions
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_client_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_client_forms FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_client_forms;
CREATE POLICY tenant_isolation ON insurance_client_forms
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_issuance ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_issuance FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_issuance;
CREATE POLICY tenant_isolation ON insurance_issuance
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_issuance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_issuance_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_issuance_settings;
CREATE POLICY tenant_isolation ON insurance_issuance_settings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);
UPDATE subscriptions SET feature_flags_override = coalesce(feature_flags_override, '{}'::jsonb) || '{"insuranceIssuance": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
