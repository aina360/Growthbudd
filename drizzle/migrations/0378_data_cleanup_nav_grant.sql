-- Data Clean-up (0375, 2026-12-18) joined the Sidebar Access catalog after most firms already had a SAVED
-- allow-list. A saved list grants only what it names (src/config/nav-access.ts), so the page stayed hidden
-- from the menu (We Care's owner found "No module matches 'Data'"). Same shape as 0262 / 0347 / 0348.
-- Additive only; the role rule (owner only) still applies on top.
--   1. every firm's own sidebar grant  (subscriptions.allowed_nav, when set)
--   2. every package's feature list    (packages.enabled_features, when set)
--   3. every team member's own grant that already has Merge Clients (same group); owners get the firm's set
-- subscriptions and users carry FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions
   SET allowed_nav = allowed_nav || '["/dashboard/data-cleanup"]'::jsonb
 WHERE allowed_nav IS NOT NULL
   AND jsonb_typeof(allowed_nav) = 'array'
   AND NOT allowed_nav ? '/dashboard/data-cleanup';

UPDATE packages
   SET enabled_features = enabled_features || '["/dashboard/data-cleanup"]'::jsonb
 WHERE jsonb_typeof(enabled_features) = 'array'
   AND jsonb_array_length(enabled_features) > 0
   AND NOT enabled_features ? '/dashboard/data-cleanup';

UPDATE users
   SET enabled_modules = enabled_modules || '["/dashboard/data-cleanup"]'::jsonb
 WHERE enabled_modules IS NOT NULL
   AND jsonb_typeof(enabled_modules) = 'array'
   AND enabled_modules ? '/dashboard/merge-clients'
   AND NOT enabled_modules ? '/dashboard/data-cleanup';
