-- Plan Fit Meeting records: Aina's own sales meetings with MFD firms (DIY vs Aina Growth
-- Partner), saved from /super-admin/plan-fit. Platform data, not tenant data, so there is
-- no tenant_id; instead RLS admits only an Aina Admin transaction (withPlatformAdmin sets
-- app.is_platform_admin), so no tenant code path can read a firm's contact details here.
CREATE TABLE IF NOT EXISTS plan_fit_meetings (
  id          text PRIMARY KEY,
  firm        text NOT NULL,
  data        jsonb NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS plan_fit_meetings_updated_idx ON plan_fit_meetings (updated_at DESC);

ALTER TABLE plan_fit_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_fit_meetings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plan_fit_platform_only ON plan_fit_meetings;
CREATE POLICY plan_fit_platform_only ON plan_fit_meetings
  USING (current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_platform_admin', true) = 'true');
