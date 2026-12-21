import { loadTenantLicense } from "@/lib/auth/license";

/** Firm switch (Ahpal): New service request is raised for a family — whole, or chosen members. */
export const SERVICE_REQUEST_FAMILY_FLAG = "serviceRequestForFamily";

export async function serviceRequestForFamilyEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[SERVICE_REQUEST_FAMILY_FLAG] === true;
}
