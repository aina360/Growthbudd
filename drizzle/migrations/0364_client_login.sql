-- 0364 — Client login (2026-12-16).
--
-- A firm's clients sign in to their own portfolio, reports and goals with a
-- one-time code sent to the mobile or email the firm has on record
-- (lib/client-portal/*). Off for every firm until its owner switches it on.
--
-- Raw SQL only — none of these tables are in the Drizzle schema.

-- The firm's switch. No row = off.
CREATE TABLE IF NOT EXISTS client_portal_settings (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants(id),
  enabled     boolean NOT NULL DEFAULT false,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- One pending code per (firm, destination). Only a keyed hash of the code.
CREATE TABLE IF NOT EXISTS client_login_codes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  channel      text NOT NULL CHECK (channel IN ('sms', 'email')),
  destination  text NOT NULL,              -- last 10 digits, or the lower-cased email
  code_hash    text NOT NULL,
  expires_at   timestamptz NOT NULL,
  attempts     integer NOT NULL DEFAULT 0,
  sends        integer NOT NULL DEFAULT 1, -- sends in the current hour
  sent_at      timestamptz NOT NULL DEFAULT now(),
  window_start timestamptz NOT NULL DEFAULT now(),
  verified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS client_login_codes_dest ON client_login_codes (tenant_id, channel, destination);

-- A signed-in client. The cookie carries "<tenant>.<token>"; only sha256(token) is kept.
CREATE TABLE IF NOT EXISTS client_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  investor_id  uuid NOT NULL REFERENCES investors(id),
  token_hash   text NOT NULL UNIQUE,
  login_via    text NOT NULL,              -- sms | email
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS client_sessions_investor ON client_sessions (tenant_id, investor_id);

-- Per client: switched off by staff, invited, and how much they use it.
CREATE TABLE IF NOT EXISTS client_portal_status (
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  investor_id    uuid NOT NULL REFERENCES investors(id),
  disabled_at    timestamptz,
  disabled_by    uuid,
  invited_at     timestamptz,
  invited_by     uuid,
  first_login_at timestamptz,
  last_login_at  timestamptz,
  login_count    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, investor_id)
);

-- An adult family member letting the family head see their investments.
-- Minors need no row (the guardian / head sees them); everyone else must say yes.
CREATE TABLE IF NOT EXISTS client_family_shares (
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  member_investor_id uuid NOT NULL REFERENCES investors(id),
  head_investor_id   uuid NOT NULL REFERENCES investors(id),
  granted_at         timestamptz NOT NULL DEFAULT now(),
  revoked_at         timestamptz,
  PRIMARY KEY (tenant_id, member_investor_id, head_investor_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['client_portal_settings','client_login_codes','client_sessions','client_portal_status','client_family_shares'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id() OR app_is_platform_admin()) WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin())', t);
  END LOOP;
END $$;
