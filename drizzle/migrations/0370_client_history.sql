-- 0370 — A client's history: when the record was added and by whom, every change to
-- the profile field by field, and every document added or removed. The client
-- page's "View Timeline" button reads it, the same as the task Timeline (0284).
--
-- A client is changed from many places (the edit form, bulk update, the registrar
-- and Excel imports, meetings, family mapping, the client's own links), so the rule
-- lives here, where all of them pass.
--
-- Not tracked: figures the CRM works out for itself (AUM, SIP book, inflows, health,
-- last contact, import keys). The column list on the trigger is what keeps the
-- nightly refreshes from firing it at all; a new profile column goes in BOTH lists
-- below, in a new migration (tests/client-history.test.ts).
--
-- The column is `client_id`, not `investor_id`, on purpose: merging two clients and
-- the empty-placeholder sweep look for `investor_id` columns, and a history row must
-- neither move to another client nor keep an empty placeholder alive. Rows go with
-- their client when the client is erased.
--
-- WHO: the transaction's app.user_id; none (a registrar import, a client's own link,
-- a scanner) is recorded with no person and shown as "System".
--
-- Additive only.

CREATE TABLE IF NOT EXISTS client_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  client_id uuid NOT NULL REFERENCES investors(id) ON DELETE CASCADE,
  actor_user_id uuid,
  event text NOT NULL CHECK (event IN ('created', 'updated', 'document_added', 'document_removed')),
  -- { "<column>": { "from": <old>, "to": <new> }, ... }; empty for 'created'.
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_history_client_idx ON client_history (tenant_id, client_id, at DESC);

ALTER TABLE client_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON client_history;
CREATE POLICY tenant_isolation ON client_history
  USING (tenant_id = app_tenant_id() OR app_is_platform_admin())
  WITH CHECK (tenant_id = app_tenant_id() OR app_is_platform_admin());

CREATE OR REPLACE FUNCTION record_client_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  who text := current_setting('app.user_id', true);
  actor uuid;
  o jsonb;
  n jsonb;
  k text;
  diff jsonb := '{}'::jsonb;
  what text := 'created';
  tracked text[] := ARRAY[
    'name', 'name_as_per_pan', 'pan', 'dob', 'gender', 'email', 'phone', 'alternate_phone',
    'whatsapp_phone', 'mobile_relation', 'email_relation', 'avatar_url', 'occupation', 'income_range',
    'employer_name', 'address', 'investor_category', 'type_details', 'segment_tag', 'client_category',
    'bse_ucc_code', 'nse_can_code', 'nse_ucc_code', 'ucc_codes', 'mandate_status', 'mandate_ref_no',
    'mandate_amount', 'relationship_category', 'kyc_status', 'pan_aadhaar_link_status', 'residency_status',
    'aadhaar_last4', 'kyc_validated_at', 'ckyc_number', 'kra_name', 'fatca_status', 'ubo_status',
    'ipv_status', 'ipv_date', 'nominee_name', 'nominee_relation', 'nominee_dob', 'nominees', 'referrals',
    'bank_name', 'bank_account_masked', 'bank_ifsc', 'bank_accounts', 'risk_profile', 'risk_profile_score',
    'risk_profile_signed_at', 'risk_profile_expires_on', 'statement_cadence', 'language_pref', 'rm_id',
    'branch_id', 'family_id', 'family_role', 'onboarded_at', 'last_review_at', 'next_review_at',
    'review_frequency', 'review_frequency_days', 'is_minor', 'guardian_investor_id', 'status',
    'date_of_demise', 'redemption_risk_reason', 'merged_into_id', 'deleted_at', 'email_verified_at',
    'phone_verified_at', 'tags', 'notes', 'cross_sell', 'marital_status', 'mode_of_holding',
    'anniversary_date', 'tax_status', 'birth_place', 'mother_name', 'household_type', 'family_owner_name',
    'referral_client_name', 'referred_by_investor_id', 'referred_by_relation', 'referred_by_pan',
    'referred_by_mobile', 'second_holder_first_name', 'second_holder_last_name',
    'second_holder_occupation', 'second_holder_company_name', 'second_holder_birth_place',
    'second_holder_mother_name', 'second_holder_marital_status', 'custom_fields', 'birthday_gift_budget'
  ];
BEGIN
  IF who ~ '^[0-9a-fA-F-]{36}$' THEN actor := who::uuid; END IF;

  IF TG_OP = 'UPDATE' THEN
    what := 'updated';
    o := to_jsonb(OLD);
    n := to_jsonb(NEW);
    FOREACH k IN ARRAY tracked LOOP
      IF o -> k IS DISTINCT FROM n -> k THEN
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      END IF;
    END LOOP;
    IF diff = '{}'::jsonb THEN RETURN NULL; END IF;
  END IF;

  -- Recording the history must never stop the client itself from being saved. The
  -- block sits around the write only, so an unchanged row costs no subtransaction.
  BEGIN
    INSERT INTO client_history (tenant_id, client_id, actor_user_id, event, changes)
    VALUES (NEW.tenant_id, NEW.id, actor, what, diff);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_client_history failed for client %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS investors_record_history ON investors;
CREATE TRIGGER investors_record_history
  AFTER INSERT OR UPDATE OF
    name, name_as_per_pan, pan, dob, gender, email, phone, alternate_phone,
    whatsapp_phone, mobile_relation, email_relation, avatar_url, occupation, income_range,
    employer_name, address, investor_category, type_details, segment_tag, client_category,
    bse_ucc_code, nse_can_code, nse_ucc_code, ucc_codes, mandate_status, mandate_ref_no,
    mandate_amount, relationship_category, kyc_status, pan_aadhaar_link_status, residency_status,
    aadhaar_last4, kyc_validated_at, ckyc_number, kra_name, fatca_status, ubo_status,
    ipv_status, ipv_date, nominee_name, nominee_relation, nominee_dob, nominees, referrals,
    bank_name, bank_account_masked, bank_ifsc, bank_accounts, risk_profile, risk_profile_score,
    risk_profile_signed_at, risk_profile_expires_on, statement_cadence, language_pref, rm_id,
    branch_id, family_id, family_role, onboarded_at, last_review_at, next_review_at,
    review_frequency, review_frequency_days, is_minor, guardian_investor_id, status,
    date_of_demise, redemption_risk_reason, merged_into_id, deleted_at, email_verified_at,
    phone_verified_at, tags, notes, cross_sell, marital_status, mode_of_holding,
    anniversary_date, tax_status, birth_place, mother_name, household_type, family_owner_name,
    referral_client_name, referred_by_investor_id, referred_by_relation, referred_by_pan,
    referred_by_mobile, second_holder_first_name, second_holder_last_name,
    second_holder_occupation, second_holder_company_name, second_holder_birth_place,
    second_holder_mother_name, second_holder_marital_status, custom_fields, birthday_gift_budget
  ON investors
  FOR EACH ROW
  EXECUTE FUNCTION record_client_history();

-- Documents on the client's record (compliance_documents, related to an investor).
CREATE OR REPLACE FUNCTION record_client_document_history() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  who text := current_setting('app.user_id', true);
  actor uuid;
  d compliance_documents%ROWTYPE;
  what text;
BEGIN
  IF TG_OP = 'INSERT' THEN d := NEW; what := 'document_added';
  ELSE d := OLD; what := 'document_removed';
  END IF;
  IF d.related_entity_type IS DISTINCT FROM 'investor' OR d.related_entity_id IS NULL THEN RETURN NULL; END IF;

  IF who ~ '^[0-9a-fA-F-]{36}$' THEN actor := who::uuid;
  ELSIF TG_OP = 'INSERT' THEN actor := d.uploaded_by_user_id;
  END IF;

  BEGIN
    -- Not for a client that no longer exists (an erasure removing their files).
    INSERT INTO client_history (tenant_id, client_id, actor_user_id, event, changes)
    SELECT d.tenant_id, i.id, actor, what, jsonb_build_object('document', d.name)
      FROM investors i WHERE i.id = d.related_entity_id AND i.tenant_id = d.tenant_id;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'record_client_document_history failed for document %: %', d.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS compliance_documents_client_history ON compliance_documents;
CREATE TRIGGER compliance_documents_client_history
  AFTER INSERT OR DELETE ON compliance_documents
  FOR EACH ROW
  EXECUTE FUNCTION record_client_document_history();
