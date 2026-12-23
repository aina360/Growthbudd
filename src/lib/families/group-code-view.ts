/**
 * What the client page draws for Group Code (firm switch groupCodeFamily): the
 * client Family (lookup) fields, and the head of the family the client is in.
 * SERVER-ONLY.
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { customFieldDefs } from "@/db/schema";

export async function loadGroupCodeDetails(
  tx: Tx,
  tenantId: string,
  familyId: string | null,
): Promise<{ fields: Array<{ key: string; label: string }>; headName: string | null }> {
  const fields = await tx
    .select({ key: customFieldDefs.key, label: customFieldDefs.label })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.tenantId, tenantId), eq(customFieldDefs.entity, "investor"), eq(customFieldDefs.type, "family")))
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.createdAt));
  if (!familyId || !fields.length) return { fields, headName: null };
  const head = (await tx.execute(sql`
    SELECT h.name
      FROM families f
      JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                      AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = ${familyId}::uuid AND f.tenant_id = ${tenantId}::uuid`)).rows[0] as { name: string } | undefined;
  return { fields, headName: head?.name ?? null };
}
