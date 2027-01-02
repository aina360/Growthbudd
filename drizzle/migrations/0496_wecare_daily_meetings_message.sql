-- We Care Freedom Wealth, 2027-01-02: the evening meetings message in Microsoft Teams is made by the
-- CRM instead of from Zoho (flag dailyMeetingsMessage). Nothing is sent until the owner saves the
-- address in Settings, Integrations. For We Care only, matched by its tenant id.

-- subscriptions carries FORCED row-level security: the platform flag is local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions s
   SET feature_flags_override = COALESCE(s.feature_flags_override, '{}'::jsonb) || '{"dailyMeetingsMessage": true}'::jsonb
 WHERE s.tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
