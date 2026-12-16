-- "Delete records" (records.delete, 2026-12-16): one permission for deleting in every module.
-- A custom permission list is an allow-list (lib/auth/rbac.ts), so a team member with one would lose every
-- delete they have today. Add the permission to each such list; the owner unticks it where it should not be.
-- The web session carries the list it was signed with, so those people sign in again once to pick it up.
-- users carries FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE users
   SET permissions = permissions || '["records.delete"]'::jsonb,
       sessions_invalid_after = now()
 WHERE permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND jsonb_array_length(permissions) > 0
   AND NOT permissions ? 'records.delete';
