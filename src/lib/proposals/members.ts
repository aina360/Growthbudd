/**
 * Reads the people a proposal's lines are about (lib/proposals/members-core).
 * SERVER-ONLY.
 */

import { sql } from "drizzle-orm";
import type { ProposalPeople } from "./members-core";
import { lineMemberIds } from "./members-core";
import { loadProposalSnapshot } from "./snapshot";

/** A family is a household: this bounds the work one page can ask for. */
const MAX_MEMBERS = 12;

export type FamilyPerson = { id: string; name: string };

/** The family's live members. */
export async function familyPeople(tx: any, tenantId: string, familyId: string): Promise<FamilyPerson[]> {
  const r = await tx.execute(sql`
    SELECT id, name FROM investors
     WHERE tenant_id = ${tenantId}::uuid AND family_id = ${familyId}::uuid AND deleted_at IS NULL
     ORDER BY name LIMIT 60
  `);
  return r.rows as FamilyPerson[];
}

export async function loadProposalPeople(
  tx: any,
  tenantId: string,
  who: { investorId?: string | null; familyId?: string | null; leadId?: string | null },
  items: unknown
): Promise<ProposalPeople> {
  const main = await loadProposalSnapshot(tx, tenantId, who);
  const members: ProposalPeople["members"] = {};
  const ids = lineMemberIds(Array.isArray(items) ? items : []).filter((id) => id !== main?.subjectId).slice(0, MAX_MEMBERS);
  for (const id of ids) members[id] = await loadProposalSnapshot(tx, tenantId, { investorId: id });
  return { main, members };
}
