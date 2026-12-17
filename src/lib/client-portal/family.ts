/**
 * Who a client is, and whom they may see. Callers are inside withTenant.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { rowsOf } from "./rows";
import type { Channel, FamilyMember } from "./core";

/** Live clients whose record carries this mobile or email (a family may share one). */
export async function findClientsByContact(
  tx: Tx, tenantId: string, channel: Channel, destination: string,
): Promise<Array<{ id: string; name: string }>> {
  const match = channel === "sms"
    ? sql`right(regexp_replace(COALESCE(i.phone, ''), '\\D', '', 'g'), 10) = ${destination}`
    : sql`lower(btrim(COALESCE(i.email, ''))) = ${destination}`;
  const r = await tx.execute(sql`
    SELECT i.id, i.name
      FROM investors i
      LEFT JOIN client_portal_status st ON st.tenant_id = i.tenant_id AND st.investor_id = i.id
     WHERE i.tenant_id = ${tenantId}::uuid
       AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
       AND st.disabled_at IS NULL
       AND ${match}
     ORDER BY i.name
     LIMIT 20`);
  return r.rows as Array<{ id: string; name: string }>;
}

/** The client and, when they belong to a family, every live member of it. */
export async function loadFamilyMembers(tx: Tx, tenantId: string, investorId: string): Promise<FamilyMember[]> {
  const r = await tx.execute(sql`
    WITH me AS (
      SELECT i.id, i.family_id FROM investors i WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${tenantId}::uuid
    )
    SELECT i.id, i.name, i.family_role AS relation,
           (f.primary_investor_id = i.id) AS is_head,
           (COALESCE(i.is_minor, false) OR (i.dob IS NOT NULL AND i.dob > (now() AT TIME ZONE 'Asia/Kolkata')::date - interval '18 years')) AS is_minor,
           EXISTS (SELECT 1 FROM client_family_shares s
                    WHERE s.tenant_id = i.tenant_id AND s.member_investor_id = i.id
                      AND s.head_investor_id = f.primary_investor_id AND s.revoked_at IS NULL) AS shared
      FROM me
      JOIN investors i ON (i.id = me.id) OR (me.family_id IS NOT NULL AND i.family_id = me.family_id)
      LEFT JOIN families f ON f.id = i.family_id
     WHERE i.tenant_id = ${tenantId}::uuid AND i.deleted_at IS NULL AND i.merged_into_id IS NULL
     ORDER BY (i.id = ${investorId}::uuid) DESC, (f.primary_investor_id = i.id) DESC, i.name`);
  return rowsOf<{ id: string; name: string; relation: string | null; is_head: boolean | null; is_minor: boolean | null; shared: boolean | null }>(r).map((x) => ({
    id: x.id, name: x.name, relation: x.relation ?? null,
    isHead: !!x.is_head, isMinor: !!x.is_minor, sharedWithHead: !!x.shared,
  }));
}

/** The family head's investor id for this client, if they are in a family with a head. */
export async function familyHeadOf(tx: Tx, tenantId: string, investorId: string): Promise<{ id: string; name: string } | null> {
  const r = await tx.execute(sql`
    SELECT h.id, h.name
      FROM investors i
      JOIN families f ON f.id = i.family_id
      JOIN investors h ON h.id = f.primary_investor_id AND h.deleted_at IS NULL
     WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${tenantId}::uuid AND h.id <> i.id
     LIMIT 1`);
  return (r.rows[0] as { id: string; name: string } | undefined) ?? null;
}
