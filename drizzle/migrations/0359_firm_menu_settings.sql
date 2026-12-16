-- 0359 — The short menu by role (2026-12-16).
--
-- A new team member sees the 8–10 sidebar items their role works in, not the
-- whole CRM; the rest sit under "All modules" (lib/nav/short-menu.ts). The
-- owner may change each role's list or switch the short menu off for the firm
-- (Settings → Menu by role). With no row the code's defaults apply, so this
-- table starts empty and nothing changes for a firm until its owner saves.
--
-- One row per firm. Raw SQL only — not in the Drizzle schema.

CREATE TABLE IF NOT EXISTS firm_menu_settings (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
  enabled     boolean NOT NULL DEFAULT true,
  menus       jsonb NOT NULL DEFAULT '{}'::jsonb,  -- { "<role>": ["/dashboard/…", …] }
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE firm_menu_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE firm_menu_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON firm_menu_settings;
CREATE POLICY tenant_isolation ON firm_menu_settings
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
