/**
 * What the client page draws for Group Code (firm switch groupCodeFamily): the
 * client Family (lookup) fields its "Show only when" rules let through, and the head of the family the client is in.
 * SERVER-ONLY.
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { customFieldDefs } from "@/db/schema";
import { shownFields } from "@/lib/custom-fields/visibility";

export async function loadGroupCodeDetails(
  tx: Tx,
  tenantId: string,
  familyId: string | null,
  customFields?: Record<string, unknown> | null,
): Promise<{ fields: Array<{ key: string; label: string }>; headName: string | null }> {
  const defs = await tx
    .select({
      key: customFieldDefs.key, label: customFieldDefs.label, type: customFieldDefs.type,
      options: customFieldDefs.options, showWhen: customFieldDefs.showWhen,
    })
    .from(customFieldDefs)
    .where(and(eq(customFieldDefs.tenantId, tenantId), eq(customFieldDefs.entity, "investor")))
    .orderBy(asc(customFieldDefs.sortOrder), asc(customFieldDefs.createdAt));
  const fields = shownFields(defs, customFields).filter((d) => d.type === "family").map(({ key, label }) => ({ key, label }));
  if (!familyId || !fields.length) return { fields, headName: null };
  const head = (await tx.execute(sql`
    SELECT h.name
      FROM families f
      JOIN investors h ON h.id = f.primary_investor_id AND h.tenant_id = f.tenant_id
                      AND h.deleted_at IS NULL AND h.merged_into_id IS NULL
     WHERE f.id = ${familyId}::uuid AND f.tenant_id = ${tenantId}::uuid`)).rows[0] as { name: string } | undefined;
  return { fields, headName: head?.name ?? null };
}
