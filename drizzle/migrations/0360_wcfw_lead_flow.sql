-- 0360 — We Care: its own lead journey (2026-12-16).
--
-- wcfwLeadFlow — the Zoho Lead Status flow the team works by, plus the CRM's
-- risk profile and proposal: a lead stays a lead through documents, KYC,
-- IIN / CAN, the mandate and the first transaction, and is won at Transact.
-- The code holds the flow (src/lib/blueprints/wcfw-flow.ts); this migration
--   1. adds leads.onboarding_details — KYC / IIN-CAN / mandate recorded while
--      still a lead, written on the client at conversion (every firm; empty
--      unless the journey uses it),
--   2. switches the flag on for We Care Freedom Wealth only,
--   3. puts We Care's stored lead blueprint in the same order and names, and
--      adds its extra moves, so reports that read the stored blueprint agree.
-- Nothing is removed; every other firm is untouched.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS onboarding_details jsonb;

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
         || '{"wcfwLeadFlow": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND COALESCE(s.feature_flags_override ->> 'wcfwLeadFlow', 'false') <> 'true';

-- Order and names of We Care's lead blueprint (active or not).
UPDATE blueprint_stages bs
   SET stage_order = v.ord,
       stage_name = COALESCE(v.nm, bs.stage_name),
       updated_at = now()
  FROM (VALUES
    ('new', 1, NULL),
    ('call_done', 2, NULL),
    ('call_back_later', 3, NULL),
    ('call_not_connected', 4, NULL),
    ('contact_in_future', 5, NULL),
    ('meeting_scheduled', 6, NULL),
    ('meeting_pending', 7, NULL),
    ('meeting_done', 8, NULL),
    ('proposal_sent', 9, NULL),
    ('request_documents', 10, 'Proposal Approved'),
    ('documents_pending', 11, NULL),
    ('documents_received', 12, 'Document Collected'),
    ('kyc_pending', 13, NULL),
    ('online_kyc', 14, 'Video KYC in Process'),
    ('physical_kyc', 15, 'Physical KYC in Process'),
    ('kyc_registered', 16, 'KYC In Process'),
    ('modify_kyc', 17, NULL),
    ('kyc_validated', 18, 'KYC Done'),
    ('ucc_create', 19, 'IIN / CAN Created'),
    ('ucc_activated', 20, 'IIN / CAN Activated'),
    ('mandate_create', 21, 'Mandate Created'),
    ('mandate_activated', 22, 'Mandate Activated'),
    ('mandate_reject', 23, 'Mandate Rejected'),
    ('make_transaction', 24, 'Ready For Transaction'),
    ('transaction_successful', 25, 'Transact'),
    ('transaction_failed', 26, NULL),
    ('rta_forms_ready', 27, NULL),
    ('rta_client_signed', 28, NULL),
    ('rta_submitted', 29, NULL),
    ('rta_processed', 30, NULL),
    ('rta_rejected', 31, NULL),
    ('won_lead', 32, NULL),
    ('not_qualified', 33, NULL),
    ('family_mapping', 34, NULL),
    ('update_information', 35, NULL),
    ('add_in_review_sheet', 36, NULL),
    ('insurance_needs_analysis', 37, NULL),
    ('insurance_quote', 38, NULL),
    ('insurance_proposal', 39, NULL),
    ('insurance_underwriting', 40, NULL),
    ('insurance_policy_issued', 41, NULL),
    ('insurance_lost', 42, NULL)
  ) AS v(stage_key, ord, nm)
 WHERE bs.stage_key = v.stage_key
   AND bs.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND bs.blueprint_id IN (
     SELECT id FROM blueprint_definitions
      WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid AND module_name = 'leads');

-- The moves We Care's journey adds.
INSERT INTO blueprint_transitions (tenant_id, blueprint_id, from_stage_key, to_stage_key, transition_name, allowed_roles)
SELECT bd.tenant_id, bd.id, v.f, v.t, v.n, '[]'::jsonb
  FROM blueprint_definitions bd
 CROSS JOIN (VALUES
    ('proposal_sent', 'request_documents', 'Proposal Approved'),
    ('online_kyc', 'documents_received', 'Video KYC Rejected'),
    ('physical_kyc', 'documents_received', 'Physical KYC Rejected'),
    ('ucc_activated', 'make_transaction', 'Ready For Transaction'),
    ('transaction_successful', 'won_lead', 'Won Lead'),
    ('rta_processed', 'won_lead', 'Won Lead'),
    ('won_lead', 'family_mapping', 'Family Mapping')
  ) AS v(f, t, n)
 WHERE bd.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND bd.module_name = 'leads'
   AND EXISTS (SELECT 1 FROM blueprint_stages s WHERE s.blueprint_id = bd.id AND s.stage_key = v.f)
   AND EXISTS (SELECT 1 FROM blueprint_stages s WHERE s.blueprint_id = bd.id AND s.stage_key = v.t)
ON CONFLICT (blueprint_id, from_stage_key, to_stage_key) DO NOTHING;
