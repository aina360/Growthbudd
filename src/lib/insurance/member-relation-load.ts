/**
 * Each member's relation to the policyholder, for the clients the viewer may
 * open (a client outside their book gets no answer).
 */
import { sql } from "drizzle-orm";
import type { withTenant } from "@/db/client";
import type { SessionUser } from "@/lib/auth/jwt";
import { investorScopeSql } from "@/lib/investors/access";
import { relationOfMember, type RelationPerson } from "@/lib/insurance/member-relation";

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];

type PersonRow = {
  id: string; name: string | null; gender: RelationPerson["gender"]; family_id: string | null; family_role: string | null;
  guardian_investor_id: string | null; guardian_relation: string | null; is_head: boolean;
  nominees: RelationPerson["nominees"] | null; nominee_name: string | null; nominee_relation: string | null;
};

export async function relationsToHolder(
  tx: Tx,
  session: SessionUser,
  holderId: string,
  memberIds: string[],
): Promise<Record<string, string>> {
  const scope = await investorScopeSql(tx, session, "i");
  const ids = [...new Set([holderId, ...memberIds])];
  const res = await tx.execute(sql`
    SELECT i.id, i.name, i.gender, i.family_id, i.family_role, i.guardian_investor_id,
           i.type_details -> 'guardian' ->> 'relation' AS guardian_relation,
           i.nominees, i.nominee_name, i.nominee_relation,
           COALESCE(f.primary_investor_id = i.id, false) AS is_head
      FROM investors i
      LEFT JOIN families f ON f.id = i.family_id
     WHERE i.tenant_id = ${session.tenantId}::uuid
       AND i.id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
       AND i.deleted_at IS NULL AND ${scope}
  `);
  const people = new Map<string, RelationPerson>();
  for (const r of res.rows as unknown as PersonRow[]) {
    const nominees = Array.isArray(r.nominees) && r.nominees.length
      ? r.nominees
      : r.nominee_name ? [{ name: r.nominee_name, relation: r.nominee_relation }] : [];
    people.set(String(r.id), {
      id: String(r.id),
      name: String(r.name ?? ""),
      gender: r.gender ?? null,
      familyId: r.family_id ?? null,
      familyRole: r.family_role ?? null,
      isHead: !!r.is_head,
      guardianInvestorId: r.guardian_investor_id ?? null,
      guardianRelation: r.guardian_relation ?? null,
      nominees,
    });
  }
  const holder = people.get(holderId);
  const out: Record<string, string> = {};
  if (!holder) return out;
  for (const id of memberIds) {
    const member = people.get(id);
    const relation = member ? relationOfMember(member, holder) : "";
    if (relation) out[id] = relation;
  }
  return out;
}
