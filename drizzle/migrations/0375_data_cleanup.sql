-- Data clean-up: tidy emails, phones, names, cities and states, find duplicate
-- leads, and know which numbers are on WhatsApp.

-- Every correction applied from the Data clean-up page, so a batch can be
-- undone (only where the field still holds what the clean-up wrote).
CREATE TABLE IF NOT EXISTS data_fixes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  batch_id     uuid NOT NULL,
  subject_type text NOT NULL,            -- 'investor' | 'lead'
  subject_id   uuid NOT NULL,
  field        text NOT NULL,            -- 'email' | 'phone' | … | 'city' | 'state'
  before_value text,
  after_value  text,
  applied_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  applied_at   timestamptz NOT NULL DEFAULT now(),
  undone_at    timestamptz,
  undone_by    uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS data_fixes_batch_idx ON data_fixes (tenant_id, batch_id);
CREATE INDEX IF NOT EXISTS data_fixes_applied_idx ON data_fixes (tenant_id, applied_at DESC);

ALTER TABLE data_fixes ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_fixes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON data_fixes;
CREATE POLICY tenant_isolation ON data_fixes
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

-- Is this number on WhatsApp? Learnt from what happened to the firm's own
-- messages: delivered / read / a reply = 'on'; Meta's "not a WhatsApp user"
-- failure (131026) = 'not_on'. NULL = not known yet.
ALTER TABLE investors ADD COLUMN IF NOT EXISTS whatsapp_status text;
ALTER TABLE investors ADD COLUMN IF NOT EXISTS whatsapp_checked_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_status text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_checked_at timestamptz;
