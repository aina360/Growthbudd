/** COPIED VERBATIM from the CRM's src/lib/review-meetings/status-choices.ts (pure) — keep identical. */

/**
 * The statuses a person can PICK for a meeting (2026-12-02). Plain module —
 * the meeting page, the New meeting form and the list's bulk action read it.
 *
 * A meeting is Scheduled, then Completed or Cancelled. Confirmed, In progress,
 * Rescheduled and No-show are no longer offered. They stay valid values: older
 * meetings, imports and the board still carry them, and a meeting that has one
 * keeps showing it (see `withCurrentStatus`).
 */

export const MEETING_STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  confirmed: "Confirmed",
  in_progress: "In progress",
  completed: "Completed",
  rescheduled: "Rescheduled",
  cancelled: "Cancelled",
  no_show: "No-show",
};

/** The Status box on a meeting, and the list's "Set status". */
export const MEETING_STATUS_CHOICES = ["scheduled", "completed", "cancelled"] as const;

/**
 * The New meeting form's Initial status. Completed and Cancelled record a
 * meeting that already happened or fell through (see `isRecordOnlyStatus`).
 */
export const MEETING_INITIAL_STATUS_CHOICES = ["scheduled", "completed", "cancelled"] as const;

/**
 * A meeting created already Completed or Cancelled is a RECORD, not a booking
 * (as an Excel import already is): no reminder task, no "scheduled" event for
 * the client's confirmation workflow, no lead-journey advance, no joint-meeting
 * notice and no double-booking check against the RM's calendar.
 */
export const isRecordOnlyStatus = (status: string | null | undefined): boolean =>
  status === "completed" || status === "cancelled";

export type StatusOption = [value: string, label: string];

const labelOf = (s: string): string =>
  MEETING_STATUS_LABEL[s] ?? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const statusOptions = (choices: readonly string[]): StatusOption[] => choices.map((s) => [s, labelOf(s)]);

/**
 * The choices, plus the meeting's own status when it is no longer one of them —
 * so an older "Confirmed" meeting still reads Confirmed instead of a blank box.
 */
export function withCurrentStatus(choices: readonly string[], current: string | null | undefined): StatusOption[] {
  const out = statusOptions(choices);
  return current && !choices.includes(current) ? [...out, [current, labelOf(current)]] : out;
}
