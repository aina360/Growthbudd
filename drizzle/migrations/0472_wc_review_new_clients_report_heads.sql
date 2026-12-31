-- We Care, 2026-12-31. Two per-firm settings, set here for that firm alone:
--   a client onboarded in the last 180 days is not counted as overdue for a
--   review (dashboard_settings.reviewNewClientDays; src/lib/investors/review-clients.ts), and
--   a report's column headings stay in view while it scrolls (flag fixedReportHeads).
SELECT set_config('app.is_platform_admin', 'true', true);
SELECT set_config('app.tenant_id', 'd096ac77-7051-4244-b97f-ea5d04d64c17', true);

INSERT INTO dashboard_settings (tenant_id, settings)
SELECT id, '{"reviewNewClientDays": 180}'::jsonb FROM tenants WHERE id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
ON CONFLICT (tenant_id) DO UPDATE SET settings = coalesce(dashboard_settings.settings, '{}'::jsonb) || excluded.settings, updated_at = now();

UPDATE subscriptions SET feature_flags_override = coalesce(feature_flags_override, '{}'::jsonb) || '{"fixedReportHeads": true}'::jsonb
 WHERE tenant_id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
