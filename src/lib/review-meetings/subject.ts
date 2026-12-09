/**
 * Who a meeting is with: a client, a lead, or — "Other" on the New meeting
 * form — someone who is neither, named in `with_name`. Pure.
 */

/** What a meeting's tasks are about. An "Other" meeting has no record behind it,
 *  so its tasks are internal ones. */
export function meetingTaskSubject(m: { investorId?: string | null; leadId?: string | null }): {
  subjectType: "investor" | "lead" | "internal";
  subjectId: string | null;
} {
  if (m.leadId) return { subjectType: "lead", subjectId: m.leadId };
  if (m.investorId) return { subjectType: "investor", subjectId: m.investorId };
  return { subjectType: "internal", subjectId: null };
}
