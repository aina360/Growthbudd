-- The full RFQ form (2026-12-31, We Care): what the WCA CRM asked on an RFQ and
-- Aina did not. Tables in the form (workers, members, assets, past claims), the
-- papers that go with the request, priority, notes for the team only, and per
-- quote the insurer's own terms and PDF. An endorsement is a kind of its own.
--
-- Only firms with the switch insuranceRfq (0443, We Care alone) have rows here.

ALTER TABLE insurance_rfqs
  -- Rows of the form's tables, by table key (src/lib/insurance/rfq/form.ts).
  ADD COLUMN IF NOT EXISTS schedules jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'medium',
  -- Never printed or mailed. "notes" is what the insurer reads.
  ADD COLUMN IF NOT EXISTS internal_notes text,
  -- The papers: [{slot, documentId, name}], each a document on the client.
  ADD COLUMN IF NOT EXISTS files jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Print who was asked on the RFQ PDF the team downloads.
  ADD COLUMN IF NOT EXISTS list_insurers boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_link text,
  -- Where an imported request came from ("wca:95"), so it comes in once.
  ADD COLUMN IF NOT EXISTS source_ref text;
ALTER TABLE insurance_rfqs DROP CONSTRAINT IF EXISTS insurance_rfqs_priority;
ALTER TABLE insurance_rfqs ADD CONSTRAINT insurance_rfqs_priority CHECK (priority IN ('high', 'medium', 'low'));
ALTER TABLE insurance_rfqs DROP CONSTRAINT IF EXISTS insurance_rfqs_nature;
ALTER TABLE insurance_rfqs ADD CONSTRAINT insurance_rfqs_nature CHECK (nature IN ('new', 'renewal', 'port', 'endorsement'));
CREATE UNIQUE INDEX IF NOT EXISTS insurance_rfqs_source_unique ON insurance_rfqs (tenant_id, source_ref) WHERE source_ref IS NOT NULL;

ALTER TABLE insurance_rfq_quotes
  -- IDV, own damage, room rent and the like, by key (form.ts QUOTE_TERMS).
  ADD COLUMN IF NOT EXISTS terms jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The insurer's own quotation, a document on the client.
  ADD COLUMN IF NOT EXISTS document_id uuid REFERENCES compliance_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS document_name text;
