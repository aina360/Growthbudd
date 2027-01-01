/**
 * Which meetings may be deleted, not just cancelled. Pure; safe for server and client.
 *
 * By default only one entered by mistake: not completed, and with no outcome,
 * notes or action items — those are the minutes of a client conversation. With
 * the firm flag `meetingDelete` (We Care Freedom Wealth, 2027-01-01) any meeting
 * may go. Who may is unchanged: their own meetings, or every meeting for
 * someone who manages them all, and the "Delete records" permission. The audit
 * log keeps the whole meeting either way.
 */
export const MEETING_DELETE_FLAG = "meetingDelete";

const hasText = (v: unknown) => typeof v === "string" && v.trim().length > 0;

export function meetingHasRecord(m: {
  status?: string | null; outcome?: unknown; meetingNotes?: unknown; outcomeNotes?: unknown; actionItems?: unknown;
}): boolean {
  return m.status === "completed" || !!m.outcome || hasText(m.meetingNotes) || hasText(m.outcomeNotes)
    || (Array.isArray(m.actionItems) && m.actionItems.length > 0);
}
