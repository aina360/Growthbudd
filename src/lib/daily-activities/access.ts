/**
 * Who may use Daily Activities (2026-12-17, Khushi Wealth Private Limited).
 *
 * The firm: only one whose `dailyActivities` flag is on (Aina Admin → the firm →
 * Access → feature flags). Off, the menu item is not drawn and every page and
 * API answers "not found".
 *
 * The person, on the Tasks module's own permissions: someone who sees all tasks
 * (`task.view.all`; the owner always) sees and records everyone's days; anyone
 * else sees and records only their own. Writing needs a task-edit permission,
 * which the read-only Viewer (who sees all) does not hold. No permission or sidebar grant of
 * its own, for the reason the Visitor Register has none (lib/visitors/access.ts).
 */

import { loadTenantLicense } from "@/lib/auth/license";
import { can, type Capability } from "@/lib/auth/rbac";

export const DAILY_ACTIVITIES_FLAG = "dailyActivities";

export const ACTIVITY_WRITE_CAPS: Capability[] = ["task.edit.all", "task.edit.assigned"];

type SessionLike = { tenantId: string; userId: string; roles: string[]; permissions?: string[] | null };

export async function dailyActivitiesEnabled(session: Pick<SessionLike, "tenantId" | "roles">): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[DAILY_ACTIVITIES_FLAG] === true;
}

/** Throws a 404-shaped error when the firm does not have the module. */
export async function assertDailyActivities(session: Pick<SessionLike, "tenantId" | "roles">): Promise<void> {
  if (!(await dailyActivitiesEnabled(session))) throw Object.assign(new Error("Not found"), { status: 404 });
}

/** Whose days someone may reach: everything the service reads and writes is cut to this. */
export type ActivityViewer = { tenantId: string; userId: string; seesAll: boolean };

export function activityViewer(session: SessionLike): ActivityViewer {
  return { tenantId: session.tenantId, userId: session.userId, seesAll: can(session.roles, "task.view.all", session.permissions) };
}

export function canEditActivities(session: SessionLike): boolean {
  return ACTIVITY_WRITE_CAPS.some((c) => can(session.roles, c, session.permissions));
}
