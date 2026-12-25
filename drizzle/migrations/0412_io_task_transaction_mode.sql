-- Task requests: Transaction Mode (the owner's request, 2026-12-25). Switches the per-firm flag
-- taskTransactionMode on for Investment Options, matched by its tenant id (a database without that
-- firm changes nothing): a Financial row asks NSE / CAMS / Physical in place of Online / Offline.
-- Only that one key of the firm's own override is set. No schema change.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"taskTransactionMode": true}'::jsonb
 WHERE s.tenant_id = '3a23335d-b507-4504-a215-b949785500c6'::uuid
   AND COALESCE(s.feature_flags_override ->> 'taskTransactionMode', 'false') <> 'true';
