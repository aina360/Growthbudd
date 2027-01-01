-- The name a firm's insurance goes out under, and two more insurance mails.
-- 1. insurance_issuance_settings.letterhead: { name, address, logo, ... }. The
--    insurance PDFs' own letterhead (0475) is the same column, so there is one
--    place for the name; whichever of the two runs first adds it.
-- 2. insurance_mail_log also covers a mail about an insurer's quote and about
--    an opportunity.
ALTER TABLE insurance_issuance_settings ADD COLUMN IF NOT EXISTS letterhead jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE insurance_mail_log DROP CONSTRAINT IF EXISTS insurance_mail_log_entity_type_check;
ALTER TABLE insurance_mail_log ADD CONSTRAINT insurance_mail_log_entity_type_check CHECK (entity_type IN ('policy', 'claim', 'quote', 'opportunity'));

SELECT set_config('app.is_platform_admin', 'true', true);

-- We Care: insurance is We Care Assurance, mutual funds stay We Care Freedom Wealth.
INSERT INTO insurance_issuance_settings (tenant_id, letterhead)
SELECT t.id, '{"name": "We Care Assurance"}'::jsonb FROM tenants t WHERE t.id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
ON CONFLICT (tenant_id) DO UPDATE SET letterhead = insurance_issuance_settings.letterhead || excluded.letterhead
 WHERE COALESCE(insurance_issuance_settings.letterhead ->> 'name', '') = '';
