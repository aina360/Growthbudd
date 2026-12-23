/**
 * Who may use FinFreedom33's API-based Zoho move (2026-12-23): a firm with BOTH the "Zoho CRM import"
 * flag and the "pull through the API" flag (Aina Admin → the firm → Access), and inside it only an
 * owner who may also edit every client. Anyone else gets a 404 (no flag) or 403.
 */

import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { ZOHO_IMPORT_FLAG } from "../access";

export const ZOHO_PULL_FLAG = "zohoApiPull";

type SessionLike = { tenantId: string; roles: string[]; permissions?: unknown };

export async function ff33Enabled(tenantId: string, roles?: string[]): Promise<boolean> {
  const license = await loadTenantLicense(tenantId, roles);
  return license.featureFlags?.[ZOHO_IMPORT_FLAG] === true && license.featureFlags?.[ZOHO_PULL_FLAG] === true;
}

export async function assertFf33(session: SessionLike): Promise<void> {
  if (!(await ff33Enabled(session.tenantId, session.roles))) throw Object.assign(new Error("Not found"), { status: 404 });
  if (!session.roles.includes("owner") || !can(session.roles, "investor.edit.all", session.permissions as never)) {
    throw Object.assign(new Error("Only the firm's owner may move data from Zoho."), { status: 403 });
  }
}
