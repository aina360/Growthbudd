-- Daily Activities (2026-12-17, Khushi Wealth Private Limited): one row per
-- team member's day, holding the tasks done and each one's status. The module is
-- a per-firm switch (feature flag dailyActivities, src/config/feature-flags.ts);
-- the table exists for every firm but only a firm with the switch on can reach it.
--
-- The switch is turned on here for Khushi Wealth alone, matched by its ARN
-- (ARN-195636); any other firm gets it from Aina Admin -> the firm -> Access.

CREATE TABLE IF NOT EXISTS daily_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  activity_date date NOT NULL,
  tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_activities_tasks_is_list CHECK (jsonb_typeof(tasks) = 'array')
);
CREATE INDEX IF NOT EXISTS daily_activities_date_idx ON daily_activities (tenant_id, activity_date) WHERE deleted_at IS NULL;

ALTER TABLE daily_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_activities FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON daily_activities;
CREATE POLICY tenant_isolation ON daily_activities
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

-- The ARN's digits must be exactly 195636. Idempotent; only this one key of the
-- firm's own override is set, so its other flags are untouched.
UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"dailyActivities": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '195636')
   AND COALESCE(s.feature_flags_override ->> 'dailyActivities', 'false') <> 'true';
