-- 0399 — Zoho CRM → Aina through Zoho's own API (FinFreedom33 LLP, 2026-12-23).
--
-- A firm moving off Zoho connects its read-only Zoho API client (Settings → Integrations)
-- and the CRM PULLS the records itself, module by module, inside a daily call budget:
--
--   zoho_records     a faithful, read-only copy of every Zoho record pulled (its JSON, subforms
--                    included). The preview and the load read from here, so a dry run costs no
--                    Zoho call, and what Aina has no screen for (Quotes, Client Reviews,
--                    Products, Associates …) stays on file, linked to its client.
--   zoho_pull_jobs   one row per (firm, module): where the pull stopped (field group, page token),
--                    how many records, when the last full pull began (the next pull asks Zoho only
--                    for what changed since).
--
-- A client's Zoho folio (RTA_Folios) lands in `folios`, with the numbers Zoho held kept apart
-- in `zoho_snapshot` — never in `schemes`/`aum`, which the registrar feeds own and the
-- valuation reads — and its Zoho id, so a second run updates instead of duplicating.
--
-- Additive only. Zoho is never written to.

CREATE TABLE IF NOT EXISTS zoho_records (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  module           text NOT NULL,
  zoho_id          text NOT NULL,
  data             jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The Zoho contact / lead this record belongs to, when it names one (what the client page lists).
  client_zoho_id   text,
  lead_zoho_id     text,
  zoho_modified_at timestamptz,
  pulled_at        timestamptz NOT NULL DEFAULT now(),
  -- When the load last wrote it into Aina's own tables (null = not loaded yet).
  loaded_at        timestamptz,
  load_note        text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS zoho_records_unique ON zoho_records (tenant_id, module, zoho_id);
CREATE INDEX IF NOT EXISTS zoho_records_client_idx ON zoho_records (tenant_id, client_zoho_id) WHERE client_zoho_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS zoho_records_lead_idx ON zoho_records (tenant_id, lead_zoho_id) WHERE lead_zoho_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS zoho_records_load_idx ON zoho_records (tenant_id, module, loaded_at);

CREATE TABLE IF NOT EXISTS zoho_pull_jobs (
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  module           text NOT NULL,
  -- idle · running · paused · done
  state            text NOT NULL DEFAULT 'idle',
  -- Zoho allows 50 fields a call, so a wide module is read in groups; the pull is resumable.
  field_group      integer NOT NULL DEFAULT 0,
  page_token       text,
  page_no          integer NOT NULL DEFAULT 0,
  pulled           integer NOT NULL DEFAULT 0,
  calls            integer NOT NULL DEFAULT 0,
  -- Start of the last pull that finished: the next one asks only for what changed after it.
  last_full_pull_at timestamptz,
  current_started_at timestamptz,
  last_error       text,
  last_run_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, module)
);

ALTER TABLE folios ADD COLUMN IF NOT EXISTS zoho_record_id text;
ALTER TABLE folios ADD COLUMN IF NOT EXISTS zoho_snapshot jsonb;
CREATE INDEX IF NOT EXISTS folios_zoho_record_idx ON folios (tenant_id, zoho_record_id) WHERE zoho_record_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['zoho_records','zoho_pull_jobs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id() OR app_is_platform_admin()) WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin())', t);
  END LOOP;
END $$;
