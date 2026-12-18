/**
 * Tasks list → Client / Lead is the FIRST column and Task the second (2026-12-18,
 * Shah Financial Services, ARN-173086). Firm switch `taskClientColumnFirst`.
 *
 * Only the order of the two columns changes (the PAN column, where a firm has it,
 * stays right after Client / Lead). Nothing about which tasks are listed, the task's
 * title, search, export or the board changes. Client names lead the row, so the
 * column is a little wider to keep them readable.
 */

export const TASK_CLIENT_COLUMN_FIRST_FLAG = "taskClientColumnFirst";

/** Tailwind width of the Client / Lead column. */
export function clientColumnWidth(clientFirst: boolean): string {
  return clientFirst ? "w-48" : "w-32";
}
