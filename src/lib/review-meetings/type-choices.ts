/**
 * The meeting types the New meeting form offers. A firm with `noFollowUpMeeting` (We Care,
 * 2026-12-31) has no "Follow-up Meeting"; older follow-ups keep their type. Pure: client-safe.
 * The app's copy is in mobile/src/features/forms/review-meetings.ts.
 */

export const NO_FOLLOW_UP_MEETING_FLAG = "noFollowUpMeeting";

const ALL = [
  ["new", "New Meeting"],
  ["review", "Review Meeting"],
  ["follow_up", "Follow-up Meeting"],
] as const;

export const meetingTypeChoices = (noFollowUp: boolean) => ALL.filter(([key]) => !(noFollowUp && key === "follow_up"));

/**
 * The type a new form starts on. A screen may ask for one ("Schedule Follow-up Meeting" on a lead);
 * where that one is not offered, a lead gets New Meeting (review meetings count toward review targets).
 */
export function startMeetingType(asked: string | undefined, noFollowUp: boolean, forLead: boolean): string {
  if (meetingTypeChoices(noFollowUp).some(([key]) => key === asked)) return asked!;
  return asked === "follow_up" && forLead ? "new" : "review";
}
