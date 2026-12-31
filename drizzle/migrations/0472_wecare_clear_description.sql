-- We Care Freedom Wealth (ARN-249212), 2026-12-31. One per-firm switch
-- (src/config/feature-flags.ts), switched on here for this one firm, matched by
-- its ARN; any other firm gets it from Aina Admin -> the firm -> Feature flags:
--   taskClearDescription   emptying a saved task's Description removes it
--
-- No schema change; the Timeline already records description edits (0284).
-- Idempotent; only this key of the firm's own override is set.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"taskClearDescription": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"taskClearDescription": true}'::jsonb);
