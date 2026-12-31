-- "Add new schemes" (scheme.add, 2026-12-31): adding to the Scheme Master ("New scheme" and
-- "Sync from AMFI") went with "Edit compliance records"; it is now a permission of its own.
-- A custom permission list is an allow-list (lib/auth/rbac.ts), so a person whose list has
-- compliance.edit would lose what they have today: add the new permission to each such list.
-- The owner unticks it where it should not be. Lists without compliance.edit are left alone.
-- The web session carries the list it was signed with, so those people sign in again once.
-- users carries FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE users
   SET permissions = permissions || '["scheme.add"]'::jsonb,
       sessions_invalid_after = now()
 WHERE permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND permissions ? 'compliance.edit'
   AND NOT permissions ? 'scheme.add';
