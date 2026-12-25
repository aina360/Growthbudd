/**
 * Who may use Company Master (2026-12-25, Akshar Invest).
 *
 * The firm: only one whose `companyMaster` flag is on (Aina Admin → the firm →
 * Access → feature flags). Off, the menu item is not drawn and every page and
 * API answers "not found".
 *
 * The person: everyone on that firm's team may read; adding, editing and
 * deleting needs a task-edit permission, which every working role holds and the
 * read-only Viewer does not. As with Couriers, there is no permission or sidebar
 * grant of its own on purpose. Meetings and tasks shown on a person's page keep
 * their own modules' rules.
 */

import { loadTenantLicense } from "@/lib/auth/license";
import { can, type Capability } from "@/lib/auth/rbac";

export const COMPANY_MASTER_FLAG = "companyMaster";

export const COMPANY_WRITE_CAPS: Capability[] = ["task.edit.all", "task.edit.assigned"];

type SessionLike = { tenantId: string; roles: string[]; permissions?: string[] | null };

export async function companyMasterEnabled(session: Pick<SessionLike, "tenantId" | "roles">): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[COMPANY_MASTER_FLAG] === true;
}

/** Throws a 404-shaped error when the firm does not have Company Master. */
export async function assertCompanyMaster(session: Pick<SessionLike, "tenantId" | "roles">): Promise<void> {
  if (!(await companyMasterEnabled(session))) throw Object.assign(new Error("Not found"), { status: 404 });
}

export function canEditCompanies(session: SessionLike): boolean {
  return COMPANY_WRITE_CAPS.some((c) => can(session.roles, c, session.permissions));
}
