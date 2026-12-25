/**
 * The person a task or a meeting is linked to. Used by the Tasks and Meetings
 * create paths, and by their pages to show who it is.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { assertCompanyMaster } from "./access";

export type LinkedPerson = { id: string; name: string; companyName: string };

export async function findPerson(tx: Tx, tenantId: string, id: string): Promise<LinkedPerson | null> {
  const r = await tx.execute(sql`
    SELECT p.id, p.name, c.name AS company_name
      FROM company_contacts p
      JOIN company_master c ON c.id = p.company_id
     WHERE p.id = ${id}::uuid AND p.tenant_id = ${tenantId}::uuid AND p.deleted_at IS NULL
     LIMIT 1
  `);
  const row = r.rows[0] as { id: string; name: string; company_name: string } | undefined;
  return row ? { id: row.id, name: row.name, companyName: row.company_name } : null;
}

/** For a create path: the person, or a refusal (the firm has no Company Master, or no such person). */
export async function assertPerson(
  tx: Tx,
  session: { tenantId: string; roles: string[] },
  id: string,
): Promise<LinkedPerson> {
  await assertCompanyMaster(session);
  const person = await findPerson(tx, session.tenantId, id);
  if (!person) throw Object.assign(new Error("That company employee was not found"), { status: 404 });
  return person;
}
