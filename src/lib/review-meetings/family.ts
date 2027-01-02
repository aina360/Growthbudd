/**
 * A meeting with a family (firm switch meetingWithFamily): `family_id` is the
 * family, `investor_id` the member who attended and `with_family` is true. It
 * belongs on every member's record, so a query for one client's meetings adds
 * one of these beside its own `investor_id` test. A meeting that only carries a
 * family_id (a family page's review, from before the switch) is not matched.
 *
 * Membership is read as it stands: a family merge moves family_id with the
 * members, and a member moved to another family takes that family's meetings.
 */
import { sql, type SQL } from "drizzle-orm";

/** `<alias>` is review_meetings; true for a family meeting of this client's family. */
export function familyMeetingOfSql(investorId: string, alias = "m"): SQL {
  const col = (c: string) => sql.raw(`${alias}.${c}`);
  return sql`(${col("with_family")} AND ${col("family_id")} = (SELECT fm_i.family_id FROM investors fm_i WHERE fm_i.id = ${investorId}::uuid))`;
}

/** Correlated: the client is the investors row `<i>` — their own meetings and their family's. */
export function ownOrFamilyMeetingSql(m = "m", i = "i"): SQL {
  return sql.raw(`(${m}.investor_id = ${i}.id OR (${m}.with_family AND ${m}.family_id = ${i}.family_id))`);
}
