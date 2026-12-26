-- Proposals: stop a SIP, redeem and repurchase, the family member on each line, and "Assign task"
-- (Investment Options, 2026-12-26). For Investment Options only, matched by its tenant id (a database
-- without that firm changes nothing). No schema change: proposal lines and task details are JSON.
-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"proposalPortfolioChanges": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND COALESCE(s.feature_flags_override ->> 'proposalPortfolioChanges', 'false') <> 'true';
