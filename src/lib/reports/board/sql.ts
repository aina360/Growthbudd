/**
 * SQL helpers for the MIS board loaders. SERVER-ONLY.
 */

import { sql, type SQL } from "drizzle-orm";

/**
 * A TIMESTAMP column inside India calendar days [start, end) — both bounds
 * are 'YYYY-MM-DD' and the end is exclusive (monthBounds / fyBounds). The
 * edges are India midnight, so a row created at 00:30 IST on the 1st lands in
 * its own month; comparing a timestamptz to a bare date string would read the
 * date at the SESSION's midnight (UTC), five and a half hours late.
 * Index-friendly: the column itself is never wrapped.
 */
/**
 * A business entry (alias `be`) belongs to a branch the way every booked
 * figure does (lib/metrics/entries.ts): its CLIENT's branch when it names a
 * client, otherwise the branch of the RM who booked it.
 */
export function entryInBranch(branchId: string): SQL {
  return sql`COALESCE(
    (SELECT eb_i.branch_id FROM investors eb_i WHERE eb_i.id = be.investor_id),
    (SELECT eb_u.branch_id FROM users eb_u WHERE eb_u.id = be.rm_id)
  ) = ${branchId}`;
}

export function tsInIndiaDays(col: SQL, start: string, end: string): SQL {
  return sql`(${col} >= (${start}::date)::timestamp AT TIME ZONE 'Asia/Kolkata' AND ${col} < (${end}::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
}
