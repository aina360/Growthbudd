-- Risk profile "Save draft": the questionnaire answers an RM has recorded but the
-- client has not signed off yet (they could not give the OTP then). One per
-- client; saving again replaces it. Not a risk profile: nothing reads it as one.

CREATE TABLE IF NOT EXISTS risk_profile_drafts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE CASCADE,
  age         integer,
  answers     jsonb NOT NULL DEFAULT '{}'::jsonb,
  rm_remarks  text,
  saved_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS risk_profile_drafts_client_idx ON risk_profile_drafts (tenant_id, investor_id);

ALTER TABLE risk_profile_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE risk_profile_drafts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON risk_profile_drafts;
CREATE POLICY tenant_isolation ON risk_profile_drafts
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

-- A draft is finished with as soon as the client signs off a profile by any
-- route (OTP, their own link, a signed form). A category typed in by staff
-- ('rm_entry') is not the client's sign-off and leaves it.
CREATE OR REPLACE FUNCTION drop_risk_profile_draft() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.verification_method <> 'rm_entry' THEN
    DELETE FROM risk_profile_drafts WHERE tenant_id = NEW.tenant_id AND investor_id = NEW.investor_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS risk_profile_responses_drop_draft ON risk_profile_responses;
CREATE TRIGGER risk_profile_responses_drop_draft
  AFTER INSERT ON risk_profile_responses
  FOR EACH ROW EXECUTE FUNCTION drop_risk_profile_draft();
