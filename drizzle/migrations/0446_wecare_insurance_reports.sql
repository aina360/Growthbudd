-- Insurance Reports with the Weekly Meeting (2026-12-31): switched on for
-- We Care Freedom Wealth alone. Every other firm stays without them until its
-- own switch "insuranceReports" is turned on.

SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions
   SET feature_flags_override = COALESCE(feature_flags_override, '{}'::jsonb) || '{"insuranceReports": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
