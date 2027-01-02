-- We Care Freedom Wealth (ARN-249212), 2027-01-02: their custom report "Daily Business
-- Report" is emailed to everyone in the team every day at 6 PM India time, with the Excel
-- file, and "Everyone in the team" is offered on a report's schedule (reportsToEveryone).
-- The firm is matched by its ARN. No schema change; runs once.

-- subscriptions, tenants and saved_reports force row-level security; this finds the firm by
-- ARN across tenants, so it runs with the platform flag the tenant_isolation policy
-- honours. Local to this file's transaction.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"reportsToEveryone": true}'::jsonb
 WHERE s.tenant_id IN (SELECT t.id FROM tenants t WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212')
   AND NOT (COALESCE(s.feature_flags_override, '{}'::jsonb) @> '{"reportsToEveryone": true}'::jsonb);

-- One report only, so nobody gets two: the one that opens on Today, else the oldest. It
-- opens on Today (so the email holds the day's business); typed emails already on it stay.
UPDATE saved_reports r
   SET schedule = jsonb_build_object(
         'freq', 'daily', 'hour', 18, 'everyone', true, 'attach', true, 'enabled', true,
         'userIds', '[]'::jsonb, 'emails', COALESCE(r.schedule -> 'emails', '[]'::jsonb)),
       chart_options = CASE WHEN COALESCE(r.chart_options ->> 'openPeriod', '') = ''
         THEN CASE WHEN jsonb_typeof(r.chart_options) = 'object' THEN r.chart_options ELSE '{}'::jsonb END
              || '{"openPeriod": "today"}'::jsonb
         ELSE r.chart_options END,
       updated_at = now()
 WHERE r.id = (
   SELECT x.id FROM saved_reports x
     JOIN tenants t ON t.id = x.tenant_id
    WHERE regexp_replace(t.arn, '[^0-9]', '', 'g') = '249212'
      AND x.deleted_at IS NULL
      AND lower(btrim(x.name)) = 'daily business report'
    ORDER BY (x.chart_options ->> 'openPeriod' = 'today') DESC NULLS LAST, x.created_at, x.id
    LIMIT 1
 );
