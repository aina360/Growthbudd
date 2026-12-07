-- 0318 — Investment Options team feedback, batch 2 (2026-12-07).
--
-- 1. scheme_master.benchmark — the scheme's benchmark index as the firm
--    records it (empty for every firm until filled in the Scheme Master).
-- 2. Per-firm flags for Investment Options only (config/feature-flags.ts):
--    moreServiceTypes, taskRequestEdit, attachmentsTable, clientReviews,
--    systematicSheet, advancedListFilter. Only those keys of the firm's own
--    override are set.

ALTER TABLE scheme_master ADD COLUMN IF NOT EXISTS benchmark text;

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"moreServiceTypes": true, "taskRequestEdit": true, "attachmentsTable": true, "clientReviews": true, "systematicSheet": true, "advancedListFilter": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid;
