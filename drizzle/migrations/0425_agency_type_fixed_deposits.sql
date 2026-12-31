-- Agency Master: "Business" is now "Type of Company" and can be Fixed Deposits
-- (2026-12-28). Existing values keep their meaning.
ALTER TABLE insurance_agencies DROP CONSTRAINT IF EXISTS insurance_agencies_segment;
ALTER TABLE insurance_agencies ADD CONSTRAINT insurance_agencies_segment
  CHECK (segment IS NULL OR segment IN ('life', 'general', 'fixed_deposits', 'both'));
