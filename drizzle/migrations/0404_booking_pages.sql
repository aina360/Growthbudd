-- 0404 — Meeting booking link (one per team member), 2026-12-24.
--
-- Each person may switch on a public page, /book/<token>, where a client picks a free
-- time and the meeting lands in the CRM on that person's calendar (lib/booking). The
-- row holds the person's own settings: how long, which hours, how much notice. The
-- meeting itself is an ordinary review_meetings row — nothing about a booking is
-- stored here.
--
-- token is the page's only credential: random, unique across firms, and replaced when
-- the person asks for a new link (the old one stops working at once).
--
-- Additive only.

CREATE TABLE IF NOT EXISTS booking_pages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token            text NOT NULL,
  is_active        boolean NOT NULL DEFAULT false,
  title            text,
  duration_minutes integer NOT NULL DEFAULT 30 CHECK (duration_minutes IN (15, 30, 45, 60)),
  -- { "mon": [{ "from": "10:00", "to": "18:00" }], ... } in India time; a missing day is off.
  weekly_hours     jsonb NOT NULL DEFAULT '{}'::jsonb,
  buffer_minutes   integer NOT NULL DEFAULT 0 CHECK (buffer_minutes BETWEEN 0 AND 120),
  min_notice_hours integer NOT NULL DEFAULT 4 CHECK (min_notice_hours BETWEEN 0 AND 168),
  max_days_ahead   integer NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 90),
  -- The meeting modes of review_meetings.meeting_mode.
  mode             text NOT NULL DEFAULT 'office' CHECK (mode IN ('office', 'client_place', 'online', 'phone')),
  location         text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS booking_pages_token_uq ON booking_pages (token);
CREATE UNIQUE INDEX IF NOT EXISTS booking_pages_user_uq ON booking_pages (tenant_id, user_id);

ALTER TABLE booking_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON booking_pages;
CREATE POLICY tenant_isolation ON booking_pages
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());
