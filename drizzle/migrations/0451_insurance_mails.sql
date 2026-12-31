-- Insurance mails and alerts (2026-12-31, We Care): the mails their old
-- insurance CRM sent clients by itself, each with its own on/off switch.
--
-- Every mail starts switched OFF, and a switch carries the moment it was turned
-- on: nothing that happened before then is ever mailed. All of it sits behind
-- the per-firm switch insuranceMails, on for We Care alone.

CREATE TABLE IF NOT EXISTS insurance_mail_switches (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  -- NULL is off. Turning a mail on again starts from that moment.
  on_since timestamptz,
  changed_by uuid REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS insurance_mail_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- Whose mailbox each line's mails leave from; NULL is the policy's own person.
  personal_sender uuid REFERENCES users(id) ON DELETE SET NULL,
  commercial_sender uuid REFERENCES users(id) ON DELETE SET NULL,
  copy_to text,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One row per mail or alert, written BEFORE it goes, so none can go twice.
CREATE TABLE IF NOT EXISTS insurance_mail_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('policy', 'claim')),
  entity_id uuid NOT NULL,
  -- What it was about: the due date of a renewal, the day mark of a claim.
  stamp text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'skipped', 'failed')),
  reason text,
  communication_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS insurance_mail_log_once ON insurance_mail_log (tenant_id, key, entity_id, stamp);
CREATE INDEX IF NOT EXISTS insurance_mail_log_recent ON insurance_mail_log (tenant_id, created_at);

ALTER TABLE insurance_mail_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_mail_switches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_mail_switches;
CREATE POLICY tenant_isolation ON insurance_mail_switches
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_mail_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_mail_settings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_mail_settings;
CREATE POLICY tenant_isolation ON insurance_mail_settings
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

ALTER TABLE insurance_mail_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE insurance_mail_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON insurance_mail_log;
CREATE POLICY tenant_isolation ON insurance_mail_log
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');

-- We Care Freedom Wealth, by id. The page appears; no mail is on.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"insuranceMails": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'insuranceMails', 'false') <> 'true';
