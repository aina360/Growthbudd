import { loadTenantLicense } from "@/lib/auth/license";
import { REGULAR_GROWTH_FLAG } from "./regular-growth";

/** Does this firm keep only Regular Plan, Growth option schemes? */
export async function regularGrowthOnly(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[REGULAR_GROWTH_FLAG] === true;
}
