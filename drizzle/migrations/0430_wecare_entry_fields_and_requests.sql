-- We Care Freedom Wealth (ARN-249212), 2026-12-29. Four per-firm switches
-- (src/config/feature-flags.ts), switched on here for this one firm, matched by
-- its ARN; any other firm gets them from Aina Admin -> the firm -> Feature flags:
--   entryStatusNoneReject   Business Entry Status also offers None and Reject
--   entryTransactionType    Business Entry has Transaction Type (Physical / Online)
--   sipNoAssetClass         a SIP line on a Business Entry has no Asset class box
--   extraFinancialRequests  ten more Financial requests on New task
--
-- Also adds the column the Transaction Type is kept in. Idempotent; only these
-- four keys of the firm's own override are set.

ALTER TABLE business_entries ADD COLUMN IF NOT EXISTS transaction_type text;

-- subscriptions and tenants force row-level security; this finds the firm by ARN
-- across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb)
       || '{"entryStatusNoneReject": true, "entryTransactionType": true, "sipNoAssetClass": true, "extraFinancialRequests": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb)
       @> '{"entryStatusNoneReject": true, "entryTransactionType": true, "sipNoAssetClass": true, "extraFinancialRequests": true}'::jsonb);
