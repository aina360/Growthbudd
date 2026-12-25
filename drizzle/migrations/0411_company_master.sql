-- Company Master (2026-12-25, Akshar Invest): the outside companies a firm works
-- with — mutual funds, insurance companies, banks and others — and the people
-- at each of them. A person keeps one record when they change company: the
-- company they left is kept in company_contact_moves. Meetings and tasks (and
-- so follow-ups) can be linked to the person; notes are kept here.
--
-- The module is a per-firm switch (feature flag companyMaster,
-- src/config/feature-flags.ts); the tables exist for every firm but only a firm
-- with the switch on can reach them. Switched on here for Akshar Invest alone,
-- matched by its ARN (ARN-110756).

CREATE TABLE IF NOT EXISTS company_master (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  company_type text NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  -- The firm's own code with this company (distributor / agency / broker code).
  our_code text,
  associated_since date,
  phone text,
  email text,
  website text,
  address text,
  city text,
  remarks text,
  created_by uuid REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_master_type CHECK (company_type IN ('amc', 'insurance', 'bank', 'other')),
  CONSTRAINT company_master_status CHECK (status IN ('active', 'inactive'))
);
CREATE UNIQUE INDEX IF NOT EXISTS company_master_name_unique
  ON company_master (tenant_id, lower(name)) WHERE deleted_at IS NULL;

-- A person at one of those companies, with the company they are at now.
CREATE TABLE IF NOT EXISTS company_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  company_id uuid NOT NULL REFERENCES company_master(id),
  name text NOT NULL,
  designation text,
  mobile text,
  email text,
  branch text,
  department text,
  joined_on date,
  created_by uuid REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_contacts_company_idx
  ON company_contacts (tenant_id, company_id) WHERE deleted_at IS NULL;

-- One row for each company a person has left, as their details stood there.
CREATE TABLE IF NOT EXISTS company_contact_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  contact_id uuid NOT NULL REFERENCES company_contacts(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES company_master(id),
  designation text,
  branch text,
  department text,
  mobile text,
  email text,
  from_date date,
  to_date date NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_contact_moves_contact_idx
  ON company_contact_moves (tenant_id, contact_id);
CREATE INDEX IF NOT EXISTS company_contact_moves_company_idx
  ON company_contact_moves (tenant_id, company_id);

CREATE TABLE IF NOT EXISTS company_contact_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  contact_id uuid NOT NULL REFERENCES company_contacts(id) ON DELETE CASCADE,
  body text NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_contact_notes_contact_idx
  ON company_contact_notes (tenant_id, contact_id, created_at);

-- The person a meeting or a task is with / about.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS company_contact_id uuid;
ALTER TABLE review_meetings ADD COLUMN IF NOT EXISTS company_contact_id uuid;
CREATE INDEX IF NOT EXISTS tasks_company_contact_idx
  ON tasks (tenant_id, company_contact_id) WHERE company_contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS review_meetings_company_contact_idx
  ON review_meetings (tenant_id, company_contact_id) WHERE company_contact_id IS NOT NULL;

ALTER TABLE company_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_master FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON company_master;
CREATE POLICY tenant_isolation ON company_master
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE company_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON company_contacts;
CREATE POLICY tenant_isolation ON company_contacts
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE company_contact_moves ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_contact_moves FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON company_contact_moves;
CREATE POLICY tenant_isolation ON company_contact_moves
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE company_contact_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_contact_notes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON company_contact_notes;
CREATE POLICY tenant_isolation ON company_contact_notes
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

-- Idempotent; only this one key of the firm's own override is set.
UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"companyMaster": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '110756')
   AND COALESCE(s.feature_flags_override ->> 'companyMaster', 'false') <> 'true';
