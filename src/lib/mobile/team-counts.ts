/**
 * "By team member" for the phone app: the web strip's buttons
 * (lib/team-strip.ts) behind `?team=1` on the task, lead and opportunity lists.
 * Same people, same gates (the firm's switch, Owner / Admin), same count: the
 * list's own filters with the person filter set aside.
 */

import { sql } from "drizzle-orm";
import { teamChips, type TeamChip, type TeamPerson } from "@/lib/team-strip";

/** `rows`: one per person, as a GROUP BY returns them; nobody's records are left out. */
export async function teamCountChips(tx: any, tenantId: string, rows: Iterable<{ id: string | null; n: number | string }>): Promise<TeamChip[]> {
  const people = await tx.execute(sql`
    SELECT id, name, CASE WHEN deleted_at IS NULL THEN status::text ELSE 'deleted' END AS status, roles
      FROM users WHERE tenant_id = ${tenantId}::uuid
  `);
  const counts = new Map<string, number>();
  for (const r of rows) if (r.id) counts.set(r.id, Number(r.n));
  return teamChips(people.rows as TeamPerson[], counts);
}
