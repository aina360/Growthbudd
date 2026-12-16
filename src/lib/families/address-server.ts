import { z } from "zod";
import { sql } from "drizzle-orm";
import { loadTenantLicense } from "@/lib/auth/license";
import { FAMILY_ADDRESS_FLAG } from "./address";

export const FamilyAddressBody = z.object({
  line1: z.string().max(300).optional(),
  city: z.string().max(80).optional(),
  state: z.string().max(80).optional(),
  pincode: z.string().max(12).optional(),
  country: z.string().max(60).optional(),
});

/** Does this firm type a family's address and code itself? */
export async function familyAddressEnabled(session: { tenantId: string; roles: string[] }): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[FAMILY_ADDRESS_FLAG] === true;
}

/**
 * A typed family code must be the firm's only one (ignoring case). Takes the
 * same lock as nextFamilyCode, so two saves cannot both take it.
 */
export async function assertFamilyCodeFree(tx: any, tenantId: string, code: string, exceptFamilyId?: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${tenantId}:family-code`}, 0))`);
  const r = await tx.execute(sql`
    SELECT COALESCE(family_name, head_name) AS name
      FROM families
     WHERE tenant_id = ${tenantId}::uuid AND lower(family_code) = lower(${code})
       ${exceptFamilyId ? sql`AND id <> ${exceptFamilyId}::uuid` : sql``}
     LIMIT 1`);
  const other = (r.rows[0] as { name?: string } | undefined)?.name;
  if (other !== undefined) {
    throw Object.assign(new Error(`Family code ${code} is already used by ${other}.`), { status: 409 });
  }
}
