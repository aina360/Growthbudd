-- Blueprints joined the Sidebar Access catalog (2026-12-12): Aina Admin can now show or hide the client
-- onboarding journey bar and Settings > Stages & journeys per firm. A saved allow-list grants only what it
-- names (src/config/nav-access.ts), so without this every firm on a saved list would lose the Blueprint the
-- moment the item was added. Everyone keeps it; Aina Admin switches it off for a firm that should not see it.
-- Same shape as 0262 (Fixed Deposits). Additive only.
--   1. every firm's own sidebar grant  (subscriptions.allowed_nav, when set)
--   2. every package's feature list    (packages.enabled_features, when set)
--   3. every team member's own grant that already includes Clients (users.enabled_modules)
-- subscriptions and users carry FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE subscriptions
   SET allowed_nav = allowed_nav || '["/dashboard/settings/blueprints"]'::jsonb
 WHERE allowed_nav IS NOT NULL
   AND jsonb_typeof(allowed_nav) = 'array'
   AND NOT allowed_nav ? '/dashboard/settings/blueprints';

UPDATE packages
   SET enabled_features = enabled_features || '["/dashboard/settings/blueprints"]'::jsonb
 WHERE jsonb_typeof(enabled_features) = 'array'
   AND jsonb_array_length(enabled_features) > 0
   AND NOT enabled_features ? '/dashboard/settings/blueprints';

UPDATE users
   SET enabled_modules = enabled_modules || '["/dashboard/settings/blueprints"]'::jsonb
 WHERE enabled_modules IS NOT NULL
   AND jsonb_typeof(enabled_modules) = 'array'
   AND enabled_modules ? '/dashboard/investors'
   AND NOT enabled_modules ? '/dashboard/settings/blueprints';
