-- 0435 — We Care: the insurance modules of their old insurance CRM, in Aina (2026-12-30).
--
-- 1. firm_menu_settings.only_roles: the roles whose people get their own list
--    of modules and nothing else (Settings -> Menu by role). NULL = the firm
--    has not chosen; an insurance desk's team is then limited to its list.
-- 2. We Care Freedom Wealth only, matched by tenant id (a database without that
--    firm changes nothing):
--      insuranceFolder    the Insurance group in the sidebar
--      insuranceJourneys  the insurance steps of an opportunity
--      companyMaster      insurers and their contacts under Work
--      insuranceDesk      the insurance team's own permissions and menu
--                         (lib/auth/insurance-desk.ts)
--      insuranceExtraFields, insuranceTypeChips   the policy fields WCA keeps
--                         per line, and the type chips above the list
-- 3. Their opportunities blueprint gets the general and life insurance steps.
--    The rows are those of 0305 (source: src/lib/opportunities/stages.ts).
--    Opportunities already open keep the journey they were opened on.
-- Idempotent. Loads no client data.

ALTER TABLE firm_menu_settings ADD COLUMN IF NOT EXISTS only_roles text[];

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE blueprint_stages s
   SET stage_order = CASE s.stage_key WHEN 'won' THEN 40 ELSE 41 END, updated_at = now()
  FROM blueprint_definitions d
 WHERE s.blueprint_id = d.id AND d.module_name = 'opportunities'
   AND d.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND s.stage_key IN ('won', 'lost');

INSERT INTO blueprint_stages (tenant_id, blueprint_id, stage_key, stage_name, description, stage_order,
                              owner_role, required_fields, sla_days, allowed_actions)
SELECT d.tenant_id, d.id, v.stage_key, v.stage_name, v.description, v.stage_order, v.owner_role, '[]'::jsonb, v.sla_days, v.actions::jsonb
  FROM blueprint_definitions d
  CROSS JOIN (VALUES
    ('gi_documents', 'Documents', 'Ask the client for the documents (an upload link) and receive them.', 20, 'sales', 3, '["docs_requested","docs_received"]'),
    ('gi_quotation', 'Quotation prepared', 'Quotes from the insurers: premium and cover.', 21, 'sales', 2, '["quotes_ready"]'),
    ('gi_review', 'Quotation reviewed with client', 'The client picks a quote — or it is lost (not qualified).', 22, 'sales', 5, '["quote_chosen"]'),
    ('gi_boe', 'Proposal with back office', 'The back office fills the proposal.', 23, 'back_office', 2, '["proposal_ready"]'),
    ('gi_payment', 'Payment collected', 'Premium collected: mode, amount and date.', 24, 'sales', 3, '["payment_collected"]'),
    ('gi_insurer', 'With insurer', 'The insurer processes it. Done when the policy is issued — it is then recorded on the client.', 25, 'back_office', 7, '["policy_issued"]'),
    ('gi_verify', 'Policy verified', 'Check the issued policy. An excess premium becomes a refund task.', 26, 'back_office', 2, '["policy_verified"]'),
    ('gi_sent', 'Policy sent to client', 'Upload the policy PDF and send it to the client — then it is won.', 27, 'sales', 2, '["policy_sent"]'),
    ('li_documents', 'Info mail & documents', 'Send the client the information and an upload link, and receive the documents.', 30, 'sales', 3, '["docs_requested","docs_received"]'),
    ('li_quotation', 'Quotation & eligibility', 'Insurer, plan, sum assured and premium; the client is eligible.', 31, 'sales', 5, '["quote_eligibility"]'),
    ('li_submitted', 'Proposal submitted', 'LIC (online or offline) or the private insurer''s software: the proposal / application number.', 32, 'back_office', 3, '["proposal_submitted"]'),
    ('li_medicals', 'Medical reports', 'The medical tests the insurer asked for, with their dates.', 33, 'back_office', 15, '["medicals_done"]'),
    ('li_decision', 'Insurer decision', 'Issued (recorded on the client), declined, withdrawn — or postponed to a revisit date.', 34, 'back_office', 15, '["policy_issued","declined","withdrawn","postponed"]'),
    ('li_post_issue', 'Post-issue', 'Data entry in the software, app registration (LIC) and the policy with the client — then it is won.', 35, 'back_office', 5, '["post_issue_done"]')
  ) AS v(stage_key, stage_name, description, stage_order, owner_role, sla_days, actions)
 WHERE d.module_name = 'opportunities'
   AND d.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
ON CONFLICT (blueprint_id, stage_key) DO NOTHING;

INSERT INTO blueprint_transitions (tenant_id, blueprint_id, from_stage_key, to_stage_key, transition_name)
SELECT d.tenant_id, d.id, v.from_key, v.to_key, v.name
  FROM blueprint_definitions d
  CROSS JOIN (VALUES
    ('identified', 'gi_documents', 'Documents'),
    ('gi_documents', 'identified', 'Back to Need identified'),
    ('gi_documents', 'gi_quotation', 'Quotation prepared'),
    ('gi_quotation', 'gi_documents', 'Back to Documents'),
    ('gi_quotation', 'gi_review', 'Quotation reviewed with client'),
    ('gi_review', 'gi_quotation', 'Back to Quotation prepared'),
    ('gi_review', 'gi_boe', 'Proposal with back office'),
    ('gi_boe', 'gi_review', 'Back to Quotation reviewed with client'),
    ('gi_boe', 'gi_payment', 'Payment collected'),
    ('gi_payment', 'gi_boe', 'Back to Proposal with back office'),
    ('gi_payment', 'gi_insurer', 'With insurer'),
    ('gi_insurer', 'gi_payment', 'Back to Payment collected'),
    ('gi_insurer', 'gi_verify', 'Policy verified'),
    ('gi_verify', 'gi_insurer', 'Back to With insurer'),
    ('gi_verify', 'gi_sent', 'Policy sent to client'),
    ('gi_sent', 'gi_verify', 'Back to Policy verified'),
    ('gi_sent', 'won', 'Won — held with us'),
    ('identified', 'li_documents', 'Info mail & documents'),
    ('li_documents', 'identified', 'Back to Need identified'),
    ('li_documents', 'li_quotation', 'Quotation & eligibility'),
    ('li_quotation', 'li_documents', 'Back to Info mail & documents'),
    ('li_quotation', 'li_submitted', 'Proposal submitted'),
    ('li_submitted', 'li_quotation', 'Back to Quotation & eligibility'),
    ('li_submitted', 'li_medicals', 'Medical reports'),
    ('li_medicals', 'li_submitted', 'Back to Proposal submitted'),
    ('li_medicals', 'li_decision', 'Insurer decision'),
    ('li_decision', 'li_medicals', 'Back to Medical reports'),
    ('li_decision', 'li_post_issue', 'Post-issue'),
    ('li_post_issue', 'li_decision', 'Back to Insurer decision'),
    ('li_post_issue', 'won', 'Won — held with us'),
    ('gi_documents', 'lost', 'Lost'),
    ('gi_quotation', 'lost', 'Lost'),
    ('gi_review', 'lost', 'Lost'),
    ('gi_boe', 'lost', 'Lost'),
    ('gi_payment', 'lost', 'Lost'),
    ('gi_insurer', 'lost', 'Lost'),
    ('gi_verify', 'lost', 'Lost'),
    ('gi_sent', 'lost', 'Lost'),
    ('li_documents', 'lost', 'Lost'),
    ('li_quotation', 'lost', 'Lost'),
    ('li_submitted', 'lost', 'Lost'),
    ('li_medicals', 'lost', 'Lost'),
    ('li_decision', 'lost', 'Lost'),
    ('li_post_issue', 'lost', 'Lost')
  ) AS v(from_key, to_key, name)
 WHERE d.module_name = 'opportunities'
   AND d.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND EXISTS (SELECT 1 FROM blueprint_stages a WHERE a.blueprint_id = d.id AND a.stage_key = v.from_key)
   AND EXISTS (SELECT 1 FROM blueprint_stages b WHERE b.blueprint_id = d.id AND b.stage_key = v.to_key)
ON CONFLICT (blueprint_id, from_stage_key, to_stage_key) DO NOTHING;

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"insuranceFolder": true, "insuranceJourneys": true, "companyMaster": true, "insuranceDesk": true,
       "insuranceExtraFields": true, "insuranceTypeChips": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
   AND NOT COALESCE(s.feature_flags_override, '{}'::jsonb)
       @> '{"insuranceFolder": true, "insuranceJourneys": true, "companyMaster": true, "insuranceDesk": true,
       "insuranceExtraFields": true, "insuranceTypeChips": true}'::jsonb;
