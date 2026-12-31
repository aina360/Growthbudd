-- Quotations made without asking the insurers first (flag insuranceRfq): the premiums are typed in,
-- and which of an RFQ's quotes go to the client is picked.
ALTER TABLE insurance_rfqs ADD COLUMN IF NOT EXISTS direct boolean NOT NULL DEFAULT false;
ALTER TABLE insurance_rfqs ADD COLUMN IF NOT EXISTS plan text;
ALTER TABLE insurance_rfqs ADD COLUMN IF NOT EXISTS client_note text;
ALTER TABLE insurance_rfq_quotes ADD COLUMN IF NOT EXISTS offered boolean NOT NULL DEFAULT true;
-- What the RFQ and quotation PDFs print: the desk's name, address, contacts, logo and team.
ALTER TABLE insurance_rfq_settings ADD COLUMN IF NOT EXISTS pdf_profile jsonb;
