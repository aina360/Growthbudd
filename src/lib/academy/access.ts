import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/jwt";

/**
 * Who may see other people's Academy progress (the Team progress report):
 * the owner, and whoever manages induction or users. Everyone sees their own.
 */
export function canSeeAcademyReport(session: Pick<SessionUser, "roles" | "permissions">): boolean {
  return (
    session.roles.includes("owner") ||
    can(session.roles, "induction.manage", session.permissions) ||
    can(session.roles, "settings.users", session.permissions)
  );
}
