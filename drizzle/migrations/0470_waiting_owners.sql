-- Work brought in from another CRM whose owner has no login here yet (2026-12-31,
-- We Care's import from WCA CRM). The record stands with held_by until the person
-- has a login; then it becomes theirs, unless someone has moved it by hand
-- (lib/imports/waiting-owners.ts). Empty for a firm that never imported.

CREATE TABLE IF NOT EXISTS waiting_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  record_type text NOT NULL,
  record_id uuid NOT NULL,
  -- As the other CRM writes it, and the form it is compared in.
  owner_name text NOT NULL,
  owner_key text NOT NULL,
  -- Who the record stood with when it came in.
  held_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Settled: given to its owner, or left because someone had moved it.
  settled_at timestamptz,
  given_to uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT waiting_owners_type CHECK (record_type IN ('client', 'opportunity', 'policy', 'claim'))
);
CREATE UNIQUE INDEX IF NOT EXISTS waiting_owners_record_unique ON waiting_owners (tenant_id, record_type, record_id);
CREATE INDEX IF NOT EXISTS waiting_owners_open_idx ON waiting_owners (tenant_id, owner_key, record_type) WHERE settled_at IS NULL;

ALTER TABLE waiting_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE waiting_owners FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON waiting_owners;
CREATE POLICY tenant_isolation ON waiting_owners
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
