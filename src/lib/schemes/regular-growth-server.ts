import { loadTenantLicense } from "@/lib/auth/license";
import { HIDE_DIRECT_FLAG, REGULAR_GROWTH_FLAG, type SchemeRules } from "./regular-growth";

/** Does this firm keep only Regular Plan, Growth option schemes? */
export async function regularGrowthOnly(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[REGULAR_GROWTH_FLAG] === true;
}

/** Both per-firm scheme rules, from one licence read. */
export async function schemeRules(session: { tenantId: string; roles: string[] }): Promise<SchemeRules> {
  const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags;
  return { regularGrowth: flags?.[REGULAR_GROWTH_FLAG] === true, hideDirect: flags?.[HIDE_DIRECT_FLAG] === true };
}
