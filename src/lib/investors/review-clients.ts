/**
 * Which clients a review is counted for.
 *
 * A firm that reviews a family in one sitting does not owe a review to each
 * member: with Settings → Dashboard thresholds → "Reviews: who is counted" on
 * "heads", every review-due figure and list counts the family head and the
 * clients without a family. The default counts every client.
 *
 * A member still counts while the family has no head to stand for it (none
 * chosen, or the head is deleted, merged, closed or exited) — otherwise the
 * whole family would drop out of reviews unseen.
 */

import { sql, type SQL } from "drizzle-orm";
import { aliveClient, col } from "@/lib/metrics/scope";

/** The firm's choice, read once per query. No tenant set (a system job) reads as "all". */
const HEADS_ONLY = sql`(SELECT rds.settings ->> 'reviewClients' FROM dashboard_settings rds
    WHERE rds.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/** True for a client whose own review is counted, on an investors alias (or the bare table's name). */
export function reviewCountedSql(alias: string): SQL {
  return sql`(${col(alias, "family_id")} IS NULL
    OR ${HEADS_ONLY} IS DISTINCT FROM 'heads'
    OR NOT EXISTS (
      SELECT 1 FROM families rf JOIN investors rh ON rh.id = rf.primary_investor_id AND rh.tenant_id = rf.tenant_id
       WHERE rf.id = ${col(alias, "family_id")} AND rf.tenant_id = ${col(alias, "tenant_id")}
         AND rh.id <> ${col(alias, "id")} AND rh.family_id = rf.id AND ${aliveClient("rh")}))`;
}
