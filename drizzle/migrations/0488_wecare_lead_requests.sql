-- We Care Freedom Wealth (ARN-249212), 2027-01-01: a lead's task may be a
-- Financial, Non-financial, Insurance or Equity one (taskLeadRequests), and each
-- Non-financial row has a Status with Link Sent and Link Approved
-- (taskServiceRowStatus). Two per-firm switches (src/config/feature-flags.ts),
-- on here for this one firm, matched by its ARN. No schema change; idempotent.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"taskLeadRequests": true, "taskServiceRowStatus": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"taskLeadRequests": true, "taskServiceRowStatus": true}'::jsonb);
