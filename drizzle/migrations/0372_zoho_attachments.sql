-- Zoho CRM attachments copied into Aina (We Care Freedom Wealth, 2026-12-17).
-- One row per Zoho attachment: where it hangs in Zoho, where it was filed in
-- Aina (a client's or lead's Documents, or a task's Attachments) and how the
-- copy went. One job row per firm drives the background copy (workers/zoho-
-- attachments.ts). Additive and idempotent.

CREATE TABLE IF NOT EXISTS zoho_attachments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  zoho_id          text NOT NULL,
  parent_zoho_id   text NOT NULL,
  parent_module    text,
  file_name        text NOT NULL,
  size_bytes       bigint,
  zoho_created_at  timestamptz,
  zoho_owner       text,
  status           text NOT NULL DEFAULT 'pending',
  reason           text,
  target_type      text,
  target_id        uuid,
  label            text,
  storage_key      text,
  attempts         integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS zoho_attachments_unique ON zoho_attachments (tenant_id, zoho_id);
CREATE INDEX IF NOT EXISTS zoho_attachments_status_idx ON zoho_attachments (tenant_id, status, parent_module);
CREATE INDEX IF NOT EXISTS zoho_attachments_parent_idx ON zoho_attachments (tenant_id, parent_zoho_id);
CREATE INDEX IF NOT EXISTS zoho_attachments_target_idx ON zoho_attachments (tenant_id, target_type, target_id);

CREATE TABLE IF NOT EXISTS zoho_attachment_jobs (
  tenant_id         uuid PRIMARY KEY REFERENCES tenants(id),
  state             text NOT NULL DEFAULT 'idle',
  daily_limit       integer NOT NULL DEFAULT 20000,
  calls_day         date,
  calls_used        integer NOT NULL DEFAULT 0,
  catalogue_cursor  text,
  catalogued_at     timestamptz,
  last_error        text,
  last_run_at       timestamptz,
  started_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['zoho_attachments','zoho_attachment_jobs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id() OR app_is_platform_admin()) WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin())', t);
  END LOOP;
END $$;
