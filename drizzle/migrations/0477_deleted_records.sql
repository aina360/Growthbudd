-- Deleted policies, claims, RFQs and leads can be brought back from Trash
-- (2026-12-31, We Care). A deleted record is kept here as it was, with what was
-- on it, for 180 days. src/lib/insurance/bin.ts.
--
-- A per-firm switch (feature flag insuranceBin); on here for We Care alone.

CREATE TABLE IF NOT EXISTS deleted_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('policy', 'claim', 'rfq')),
  record_id uuid NOT NULL,
  label text NOT NULL,
  detail text NOT NULL DEFAULT '',
  data jsonb NOT NULL,
  deleted_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deleted_records_tenant_idx ON deleted_records (tenant_id, created_at DESC);

ALTER TABLE deleted_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE deleted_records FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON deleted_records;
CREATE POLICY tenant_isolation ON deleted_records
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);
SELECT set_config('app.tenant_id', 'd096ac77-7051-4244-b97f-ea5d04d64c17', true);
UPDATE subscriptions SET feature_flags_override = coalesce(feature_flags_override, '{}'::jsonb) || '{"insuranceBin": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
