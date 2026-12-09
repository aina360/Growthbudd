-- AINA Academy: role-based training every firm's people take inside the CRM.
-- The lessons themselves (guides, quizzes, videos) are AINA's and live in code
-- (src/lib/academy/content); a firm stores only each person's progress and the
-- certificates they earned.

CREATE TABLE IF NOT EXISTS academy_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_key text NOT NULL,
  watched_seconds integer NOT NULL DEFAULT 0,
  video_position integer NOT NULL DEFAULT 0,
  video_done_at timestamptz,
  quiz_attempts integer NOT NULL DEFAULT 0,
  quiz_best_pct integer,
  passed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_progress_user_lesson_uq ON academy_progress (tenant_id, user_id, lesson_key);

CREATE TABLE IF NOT EXISTS academy_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_key text NOT NULL,
  code text NOT NULL,
  score_pct integer NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_certificates_user_track_uq ON academy_certificates (tenant_id, user_id, track_key);
CREATE UNIQUE INDEX IF NOT EXISTS academy_certificates_code_uq ON academy_certificates (code);

ALTER TABLE academy_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE academy_progress FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON academy_progress;
CREATE POLICY tenant_isolation ON academy_progress
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE academy_certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE academy_certificates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON academy_certificates;
CREATE POLICY tenant_isolation ON academy_certificates
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
