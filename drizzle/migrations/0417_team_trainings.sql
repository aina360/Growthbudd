-- Team Trainings (2026-12-25): the firm's own record of the trainings its team
-- attends — what, when, who gave it, who came, the score and the certificate —
-- and the calendar of the ones ahead. AMFI's due-diligence questionnaire asks
-- for both (5.3 / 5.4 / 5.11). Induction (lessons for new joiners) and AINA
-- Academy (learning the CRM) are separate and unchanged.

CREATE TABLE IF NOT EXISTS team_trainings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text NOT NULL,
  category text NOT NULL DEFAULT 'other',
  mode text NOT NULL DEFAULT 'in_person',
  starts_at timestamptz NOT NULL,
  duration_minutes integer,
  trainer text,
  organisation text,
  -- The address, or the joining link.
  venue text,
  is_mandatory boolean NOT NULL DEFAULT false,
  -- Due again this many months after it was held; NULL = a one-off.
  repeat_months integer,
  status text NOT NULL DEFAULT 'planned',
  notes text,
  -- The earlier training this one repeats.
  previous_id uuid REFERENCES team_trainings(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_trainings_mode CHECK (mode IN ('in_person', 'online', 'self_study')),
  CONSTRAINT team_trainings_status CHECK (status IN ('planned', 'completed', 'cancelled')),
  CONSTRAINT team_trainings_duration CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 60000),
  CONSTRAINT team_trainings_repeat CHECK (repeat_months IS NULL OR repeat_months BETWEEN 1 AND 60)
);
CREATE INDEX IF NOT EXISTS team_trainings_when_idx
  ON team_trainings (tenant_id, starts_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS team_trainings_previous_idx
  ON team_trainings (tenant_id, previous_id) WHERE previous_id IS NOT NULL;

-- One row per person per training.
CREATE TABLE IF NOT EXISTS team_training_attendees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  training_id uuid NOT NULL REFERENCES team_trainings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- invited = attendance not marked yet
  attendance text NOT NULL DEFAULT 'invited',
  score numeric(5, 2),
  certificate_no text,
  remarks text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_training_attendees_attendance CHECK (attendance IN ('invited', 'attended', 'absent')),
  CONSTRAINT team_training_attendees_score CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  CONSTRAINT team_training_attendees_once UNIQUE (training_id, user_id)
);
CREATE INDEX IF NOT EXISTS team_training_attendees_user_idx
  ON team_training_attendees (tenant_id, user_id);

-- Attendance sheets, material and certificates. user_id = the person a
-- certificate belongs to; NULL = a file of the training itself.
CREATE TABLE IF NOT EXISTS team_training_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  training_id uuid NOT NULL REFERENCES team_trainings(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  uploaded_by uuid REFERENCES users(id),
  file_name text NOT NULL,
  content_type text,
  size_bytes bigint,
  storage_key text NOT NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_training_files_training_idx
  ON team_training_files (tenant_id, training_id, created_at) WHERE deleted_at IS NULL;

ALTER TABLE team_trainings ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_trainings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON team_trainings;
CREATE POLICY tenant_isolation ON team_trainings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE team_training_attendees ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_training_attendees FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON team_training_attendees;
CREATE POLICY tenant_isolation ON team_training_attendees
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE team_training_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_training_files FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON team_training_files;
CREATE POLICY tenant_isolation ON team_training_files
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

-- The sidebar item. A saved Sidebar Access list grants only what it names
-- (src/config/nav-access.ts), so the page is added to every saved list; same
-- shape as 0406 (Approvals). subscriptions and users carry FORCED row-level
-- security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions
   SET allowed_nav = allowed_nav || '["/dashboard/trainings"]'::jsonb
 WHERE allowed_nav IS NOT NULL
   AND jsonb_typeof(allowed_nav) = 'array'
   AND NOT allowed_nav ? '/dashboard/trainings';

UPDATE packages
   SET enabled_features = enabled_features || '["/dashboard/trainings"]'::jsonb
 WHERE jsonb_typeof(enabled_features) = 'array'
   AND jsonb_array_length(enabled_features) > 0
   AND NOT enabled_features ? '/dashboard/trainings';

UPDATE users
   SET enabled_modules = enabled_modules || '["/dashboard/trainings"]'::jsonb
 WHERE enabled_modules IS NOT NULL
   AND jsonb_typeof(enabled_modules) = 'array'
   AND NOT enabled_modules ? '/dashboard/trainings';
