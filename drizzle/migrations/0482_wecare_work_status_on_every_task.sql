-- We Care Freedom Wealth (ARN-249212), 2027-01-01. The work statuses (Started,
-- In Process, Link Sent, Link Approved, Link Not Approved, Not Solved) are
-- offered on every task, not on Financial ones alone: switch taskAllWorkStatus
-- (src/config/feature-flags.ts), matched by ARN; any other firm gets it from
-- Aina Admin -> the firm -> Feature flags.
--
-- No schema change (the step lives in the task's meta). Idempotent; only this key
-- of the firm's own override is set.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"taskAllWorkStatus": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND COALESCE(s.feature_flags_override ->> 'taskAllWorkStatus', 'false') <> 'true';
