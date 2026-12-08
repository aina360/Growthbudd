-- A minor who has turned 18 takes their own PAN (2026-12-08). The registrar can go on sending their folios
-- as a minor's, under the guardian's PAN, until it records the change; the key they were filed under is
-- kept here so those rows still land on this client (src/lib/rta/client-match.ts).
--
-- Like rta_nopan_key this is read and written with raw SQL only. Idempotent; investors already has RLS.
ALTER TABLE investors ADD COLUMN IF NOT EXISTS rta_minor_key text;

CREATE INDEX IF NOT EXISTS investors_rta_minor_key_idx ON investors (tenant_id, rta_minor_key) WHERE rta_minor_key IS NOT NULL;
