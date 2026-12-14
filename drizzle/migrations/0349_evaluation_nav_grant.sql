-- Evaluation (Team: Cost of your hour, Goal to effort) joined the Sidebar Access catalog (2026-12-12). A saved
-- allow-list grants only what it names (src/config/nav-access.ts), so a firm, package or team member on a saved
-- list would not see the new item until someone ticked it. Everyone gets it; Aina Admin switches it off where it
-- should not show. Same shape as 0348 (Academy), 0347 (Blueprints) and 0262. Additive only.
--   1. every firm's own sidebar grant  (subscriptions.allowed_nav, when set)
--   2. every package's feature list    (packages.enabled_features, when set)
--   3. every team member's own grant   (users.enabled_modules, when set: they saw it before)
-- subscriptions and users carry FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions
   SET allowed_nav = allowed_nav || '["/dashboard/evaluation"]'::jsonb
 WHERE allowed_nav IS NOT NULL
   AND jsonb_typeof(allowed_nav) = 'array'
   AND NOT allowed_nav ? '/dashboard/evaluation';

UPDATE packages
   SET enabled_features = enabled_features || '["/dashboard/evaluation"]'::jsonb
 WHERE jsonb_typeof(enabled_features) = 'array'
   AND jsonb_array_length(enabled_features) > 0
   AND NOT enabled_features ? '/dashboard/evaluation';

UPDATE users
   SET enabled_modules = enabled_modules || '["/dashboard/evaluation"]'::jsonb
 WHERE enabled_modules IS NOT NULL
   AND jsonb_typeof(enabled_modules) = 'array'
   AND NOT enabled_modules ? '/dashboard/evaluation';
