-- Agency Master (Settings, below Scheme Master): the insurance agencies a firm
-- places business through — the four "Agency & sourcing" fields of a policy,
-- plus the insurer, the side (life / general) and a status. A policy keeps its
-- own copy of what was chosen, so editing or deleting an agency rewrites nothing.

CREATE TABLE IF NOT EXISTS insurance_agencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  agency_code text,
  agency_name text NOT NULL,
  insurer text,
  segment text,
  contact_no text,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  remarks text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_agencies_segment CHECK (segment IS NULL OR segment IN ('life', 'general', 'both'))
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_agencies_unique_idx ON insurance_agencies
  (tenant_id, lower(COALESCE(agency_code, '')), lower(agency_name), lower(COALESCE(insurer, '')));

ALTER TABLE insurance_agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_agencies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_agencies;
CREATE POLICY tenant_isolation ON insurance_agencies
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

-- Start each firm's list with the agencies already typed on its policies. This
-- reads every firm's policies, so it runs with the platform flag, for this
-- file's transaction only.
SELECT set_config('app.is_platform_admin', 'true', true);

INSERT INTO insurance_agencies (tenant_id, agency_code, agency_name, insurer, contact_no, email, segment)
SELECT s.tenant_id, max(s.code), max(s.name), max(s.insurer), max(s.contact), max(s.email),
       CASE WHEN bool_and(s.is_life) THEN 'life' WHEN bool_or(s.is_life) THEN 'both' ELSE 'general' END
  FROM (
    SELECT p.tenant_id,
           NULLIF(left(btrim(p.details ->> 'agencyCode'), 60), '') AS code,
           COALESCE(NULLIF(left(btrim(p.details ->> 'agencyName'), 150), ''),
                    NULLIF(left(btrim(p.details ->> 'agencyCode'), 60), '')) AS name,
           NULLIF(left(btrim(p.insurer), 150), '') AS insurer,
           NULLIF(left(btrim(p.details ->> 'agencyContact'), 20), '') AS contact,
           NULLIF(left(btrim(p.details ->> 'agencyEmail'), 200), '') AS email,
           p.policy_type IN ('term', 'ulip', 'endowment', 'money_back', 'life_other') AS is_life
      FROM insurance_policies p
  ) s
 WHERE s.name IS NOT NULL AND lower(s.name) NOT IN ('-', 'na', 'n/a', 'nil', 'none', 'direct')
 GROUP BY s.tenant_id, lower(COALESCE(s.code, '')), lower(s.name), lower(COALESCE(s.insurer, ''))
ON CONFLICT DO NOTHING;
