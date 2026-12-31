-- Insurance leads (flag insuranceLeads): the product asked for, whether the
-- policy is new or a renewal, and the company. follow_up_rung_for is the
-- follow-up date the owner has already been told about. All empty for other firms.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS insurance_product text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS policy_nature text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS company_name text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS follow_up_rung_for date;

CREATE INDEX IF NOT EXISTS leads_insurance_follow_up_idx ON leads (tenant_id, next_follow_up_at)
  WHERE insurance_product IS NOT NULL AND converted_investor_id IS NULL;

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceLeads": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insuranceLeads', 'false') <> 'true';
