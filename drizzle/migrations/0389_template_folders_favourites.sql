-- 0389 — Organising the template library (the Zoho-style templates pass, 2026-12-19).
--
-- folder    — a free-text folder name ("Birthdays", "SIP", …) the list groups by;
--             NULL is "Unfiled". Organisation only: it never changes what is sent,
--             so it can be set on a template in any state.
-- audience  — who the template is written for: clients, leads or the firm's own
--             team. NULL is "not set". The list filters by it; sending ignores it.
-- template_favourites — each person's starred templates, shown first under
--             "Favourites". Goes with the template or the person.
--
-- Additive only.

ALTER TABLE templates ADD COLUMN IF NOT EXISTS folder text;
ALTER TABLE templates ADD COLUMN IF NOT EXISTS audience text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'templates_audience_check') THEN
    ALTER TABLE templates ADD CONSTRAINT templates_audience_check
      CHECK (audience IS NULL OR audience IN ('client', 'lead', 'team'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS template_favourites (
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, template_id)
);

ALTER TABLE template_favourites ENABLE ROW LEVEL SECURITY;
ALTER TABLE template_favourites FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON template_favourites;
CREATE POLICY tenant_isolation ON template_favourites
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.is_platform_admin', true) = 'true');
