-- We Care, 2026-12-31. Two per-firm settings, set here for that firm alone:
--   reviews due count only family heads and clients without a family
--   (dashboard_settings.reviewClients; src/lib/investors/review-clients.ts), and
--   a completed review no longer books the next one by itself
--   (tenants.feature_flags.autoNextReview; src/lib/review-meetings/auto-next.ts).
SELECT set_config('app.is_platform_admin', 'true', true);
SELECT set_config('app.tenant_id', 'd096ac77-7051-4244-b97f-ea5d04d64c17', true);

INSERT INTO dashboard_settings (tenant_id, settings)
SELECT id, '{"reviewClients": "heads"}'::jsonb FROM tenants WHERE id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid
ON CONFLICT (tenant_id) DO UPDATE SET settings = coalesce(dashboard_settings.settings, '{}'::jsonb) || excluded.settings, updated_at = now();

UPDATE tenants
   SET feature_flags = coalesce(feature_flags, '{}'::jsonb) || '{"autoNextReview": false}'::jsonb, updated_at = now()
 WHERE id = 'd096ac77-7051-4244-b97f-ea5d04d64c17'::uuid;
