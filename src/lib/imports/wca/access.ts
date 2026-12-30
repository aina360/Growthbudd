/** Who may use the WCA CRM import: a firm with the "wcaImport" flag (We Care), and in it someone who may edit every client and every policy. */
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";

export const WCA_IMPORT_FLAG = "wcaImport";

type SessionLike = { tenantId: string; roles: string[]; permissions?: any };

export async function mayImportWca(session: SessionLike): Promise<boolean> {
  if (!can(session.roles, "investor.edit.all", session.permissions) || !can(session.roles, "insurance.write", session.permissions)) return false;
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[WCA_IMPORT_FLAG] === true;
}
