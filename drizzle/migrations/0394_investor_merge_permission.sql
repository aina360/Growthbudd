-- "Merge and unmerge clients" (investor.merge, 2026-12-21): merging and un-merging clients was
-- hard-wired to the owner and branch-head roles; it is now a permission in Customize Access
-- Permissions (the Owner / Admin always has it; a Branch Head has it by default).
-- A custom permission list is an allow-list (lib/auth/rbac.ts), so a Branch Head with one would
-- lose the merge they have today. Add the permission to each such list; the owner unticks it
-- where it should not be. Other roles never had it, so their lists are left alone.
-- The web session carries the list it was signed with, so those people sign in again once.
-- users carries FORCED row-level security: run with the platform flag, local to this file.
SELECT set_config('app.is_platform_admin', 'true', true);

UPDATE users
   SET permissions = permissions || '["investor.merge"]'::jsonb,
       sessions_invalid_after = now()
 WHERE permissions IS NOT NULL
   AND jsonb_typeof(permissions) = 'array'
   AND jsonb_array_length(permissions) > 0
   AND 'branch_head' = ANY(roles)
   AND NOT permissions ? 'investor.merge';
