-- The letterhead of the insurance PDFs (request, comparison, quotation, claim
-- bill sheet): name, address, logo, contacts and the motor quotation's standing
-- notes. LetterheadSettings in lib/insurance/pdf/letterhead.ts. The table has
-- its row-level security from 0462.
ALTER TABLE insurance_issuance_settings ADD COLUMN IF NOT EXISTS letterhead jsonb NOT NULL DEFAULT '{}'::jsonb;
