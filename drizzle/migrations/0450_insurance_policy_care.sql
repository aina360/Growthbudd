-- 0450 — Insurance policies: endorsements, files, renewal outcome (2026-12-31).
--
-- What We Care's old insurance CRM kept on a policy, on the policy pages they
-- already have (lib/insurance/policy-care):
--   insurance_policy_endorsements   a change asked of the insurer, from
--                                   Requested to Issued; an issued one changes
--                                   the policy, once (applied_at).
--   insurance_policies.renewed_from_id   the policy this one renews.
--   insurance_policies.renewal_outcome   the client did not renew here: lost,
--                                   or renewed elsewhere, with the reason. The
--                                   policy lapses when its period ends.
--   insurance_policies.renews_here  worked out by the database: still ours,
--                                   renewable and not refused, so every "due"
--                                   list and count reads one column.
-- A policy's files stay in insurance_policies.documents, as a meeting's do.
--
-- A per-firm switch (feature flag insurancePolicyCare); on here for We Care
-- alone, by tenant id. Idempotent. Loads no data.

ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewed_from_id uuid REFERENCES insurance_policies(id) ON DELETE SET NULL;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_outcome text;
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_reason text;
ALTER TABLE insurance_policies DROP CONSTRAINT IF EXISTS insurance_policies_renewal_outcome;
ALTER TABLE insurance_policies ADD CONSTRAINT insurance_policies_renewal_outcome
  CHECK (renewal_outcome IS NULL OR (renewal_outcome IN ('lost', 'elsewhere') AND NULLIF(btrim(renewal_reason), '') IS NOT NULL));
ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renews_here boolean GENERATED ALWAYS AS (
  renewal_outcome IS NULL
  AND lower(btrim(COALESCE(details ->> 'withUs', 'yes'))) NOT IN ('no', 'false')
  AND lower(btrim(COALESCE(details ->> 'renewable', 'yes'))) NOT IN ('no', 'false')
) STORED;
CREATE INDEX IF NOT EXISTS insurance_policies_renewed_from_idx ON insurance_policies (tenant_id, renewed_from_id) WHERE renewed_from_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS insurance_policy_endorsements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  policy_id uuid NOT NULL REFERENCES insurance_policies(id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'requested',
  endorsement_no text,
  endorsement_on date,
  -- The new sum insured, nominee or vehicle number.
  new_value text,
  -- Extra premium asked, or refunded when negative.
  premium_effect numeric(14,2),
  remarks text,
  -- Set when an issued endorsement was written onto the policy, with what changed.
  applied_at timestamptz,
  applied jsonb,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT insurance_policy_endorsements_status CHECK (status IN ('requested', 'with_insurer', 'issued'))
);
CREATE INDEX IF NOT EXISTS insurance_policy_endorsements_policy_idx ON insurance_policy_endorsements (tenant_id, policy_id, created_at DESC);

ALTER TABLE insurance_policy_endorsements ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_policy_endorsements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_policy_endorsements;
CREATE POLICY tenant_isolation ON insurance_policy_endorsements
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insurancePolicyCare": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insurancePolicyCare', 'false') <> 'true';
