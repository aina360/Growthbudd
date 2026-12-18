import { loadTenantLicense } from "@/lib/auth/license";
import { SIF_SCHEMES_FLAG } from "./sif";

/** Does this firm's Scheme Master take AMFI's SIF strategies (feature flag sifSchemes)? */
export async function sifSchemesOn(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[SIF_SCHEMES_FLAG] === true;
}
