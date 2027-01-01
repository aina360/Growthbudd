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
 * whole family would drop out of reviews unseen. A client whose own record says
 * "Family Member" does not (We Care, 2026-12-31): the firm has already said it
 * is not reviewed on its own, mapped into a family or not.
 *
 * NEW CLIENTS: with "Reviews: new clients are not overdue for" set to N days, a
 * review date that has passed is not counted until the client has been with the
 * firm that long. A review still ahead always counts, and a client with no
 * onboarding date is not taken for a new one. The default, 0, leaves nobody out.
 */

import { sql, type SQL } from "drizzle-orm";
import { aliveClient, col } from "@/lib/metrics/scope";

const today = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/** The firm's choice, read once per query. No tenant set (a system job) reads as "all". */
const HEADS_ONLY = sql`(SELECT rds.settings ->> 'reviewClients' FROM dashboard_settings rds
    WHERE rds.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)`;

/** Days a client counts as new, the same way. */
const NEW_DAYS = sql`COALESCE((SELECT (CASE WHEN rns.settings ->> 'reviewNewClientDays' ~ '^[0-9]{1,4}$' THEN rns.settings ->> 'reviewNewClientDays' END)::int
    FROM dashboard_settings rns WHERE rns.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid), 0)`;

/** True for a client whose own review is counted, on an investors alias (or the bare table's name). */
export function reviewCountedSql(alias: string): SQL {
  return sql`(${memberCountedSql(alias)} AND (
    ${col(alias, "onboarded_at")} IS NULL
    OR ${col(alias, "next_review_at")} IS NULL
    OR ${NEW_DAYS} = 0
    OR (${col(alias, "next_review_at")} AT TIME ZONE 'Asia/Kolkata')::date >= ${today}
    OR (${col(alias, "onboarded_at")} AT TIME ZONE 'Asia/Kolkata')::date <= ${today} - ${NEW_DAYS}))`;
}

function memberCountedSql(alias: string): SQL {
  return sql`(${HEADS_ONLY} IS DISTINCT FROM 'heads'
    OR EXISTS (SELECT 1 FROM families ro WHERE ro.id = ${col(alias, "family_id")} AND ro.tenant_id = ${col(alias, "tenant_id")}
                 AND ro.primary_investor_id = ${col(alias, "id")})
    OR (lower(btrim(COALESCE(${col(alias, "household_type")}, ''))) <> 'family member' AND NOT EXISTS (
      SELECT 1 FROM families rf JOIN investors rh ON rh.id = rf.primary_investor_id AND rh.tenant_id = rf.tenant_id
       WHERE rf.id = ${col(alias, "family_id")} AND rf.tenant_id = ${col(alias, "tenant_id")}
         AND rh.id <> ${col(alias, "id")} AND rh.family_id = rf.id AND ${aliveClient("rh")})))`;
}
