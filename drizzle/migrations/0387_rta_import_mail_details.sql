-- 2026-12-18 (the firm's request, modelled on their back office's "Auto Upload Summary"):
-- an RTA import says where it came from. A file the mailbox brought now records
-- when the registrar's mail arrived, which mailbox forwarded it, the registrar's
-- request number (CAMS "234187213R49", KFintech "WBTRN18205252") and the ARN the
-- mail names. All four are NULL for a file uploaded by hand, and for any mail
-- that does not state them: a blank is "not stated", never a guess.
--
-- Additive: four nullable columns. rta_file_imports already has its
-- tenant_isolation policy. The backfill reads the inbound-mail log, which links
-- each attachment to the import it queued (attachments[].importId); the request
-- number and ARN of an old row come from the mail's subject and stored snippet.
SET LOCAL statement_timeout = '10min';
SET LOCAL lock_timeout = '30s';
SELECT set_config('app.is_platform_admin', 'true', true);

ALTER TABLE rta_file_imports
  ADD COLUMN IF NOT EXISTS mail_received_at timestamptz,
  ADD COLUMN IF NOT EXISTS mail_from text,
  ADD COLUMN IF NOT EXISTS mail_reference text,
  ADD COLUMN IF NOT EXISTS arn text;

CREATE INDEX IF NOT EXISTS rta_file_imports_tenant_created_idx
  ON rta_file_imports (tenant_id, created_at DESC);

WITH links AS (
  SELECT DISTINCT ON ((a->>'importId'))
         (a->>'importId')::uuid AS import_id,
         m.received_at, m.created_at, m.from_address,
         concat_ws(' ', m.subject, m.body_snippet) AS txt
    FROM rta_inbound_messages m,
         jsonb_array_elements(COALESCE(m.attachments, '[]'::jsonb)) a
   WHERE a->>'importId' ~ '^[0-9a-fA-F-]{36}$'
   ORDER BY (a->>'importId'), m.created_at DESC
)
UPDATE rta_file_imports f
   SET mail_received_at = COALESCE(f.mail_received_at, l.received_at, l.created_at),
       mail_from        = COALESCE(f.mail_from, lower(l.from_address)),
       mail_reference   = COALESCE(f.mail_reference,
                            substring(l.txt from '\m([0-9]{6,12}R[0-9][0-9A-Z]{0,3})\M'),
                            substring(l.txt from '\m(W[BS][A-Z]{2,5}[0-9]{5,10})\M')),
       arn              = COALESCE(f.arn, substring(l.txt from '(?i)\mARN(?:\s*(?:no|code|number))?[^0-9a-z]{0,4}([0-9]{3,7})\M'))
  FROM links l
 WHERE f.id = l.import_id;
