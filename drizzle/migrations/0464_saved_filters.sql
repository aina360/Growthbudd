-- Saved filters (2026-12-31): each person's named filter combinations for a list,
-- shown at the top of that list's filter panel. Per person; kept on the server so
-- they follow the person to any device.

CREATE TABLE IF NOT EXISTS saved_filters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The list's address: /dashboard/investors, /dashboard/tasks …
  list_key text NOT NULL,
  name text NOT NULL,
  -- The list's query string, without the page number.
  params text NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_filters_name_unique ON saved_filters (tenant_id, user_id, list_key, lower(name));

ALTER TABLE saved_filters ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_filters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON saved_filters;
CREATE POLICY tenant_isolation ON saved_filters
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
