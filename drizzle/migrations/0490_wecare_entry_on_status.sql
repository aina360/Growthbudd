-- We Care Freedom Wealth (ARN-249212), 2027-01-01: a Financial task books its Business
-- entry only when a request's Status is set to "Business Entry" (taskEntryOnStatus), and
-- the Business Entries list has a Delete button on each row (businessEntryRowDelete),
-- and the entry form's Add scheme button is at the bottom (businessEntryAddBelow).
-- Per-firm switches (src/config/feature-flags.ts), on here for this one firm, matched by
-- its ARN. No schema change; idempotent.

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"taskEntryOnStatus": true, "businessEntryRowDelete": true, "businessEntryAddBelow": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"taskEntryOnStatus": true, "businessEntryRowDelete": true, "businessEntryAddBelow": true}'::jsonb);
