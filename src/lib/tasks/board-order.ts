/**
 * The order of the Tasks board's status columns (2026-12-18).
 *
 * Normally Open · In Progress · Blocked · Completed · Cancelled. With the firm
 * switch `taskBoardBlockedLast` (Akshar Invest, ARN-110756) Blocked moves to
 * stand after Completed: Open · In Progress · Completed · Blocked · Cancelled.
 * Only the order of the columns changes: which tasks sit in each, dragging a card
 * between them and the counts are untouched.
 */

export const TASK_BOARD_BLOCKED_LAST_FLAG = "taskBoardBlockedLast";

/** `columns` in the board's order, with "blocked" moved just after "completed" when asked. */
export function orderBoardColumns<T extends { key: string }>(columns: readonly T[], blockedAfterCompleted: boolean): T[] {
  const list = [...columns];
  if (!blockedAfterCompleted) return list;
  const blocked = list.findIndex((c) => c.key === "blocked");
  if (blocked < 0) return list;
  const [col] = list.splice(blocked, 1);
  const completed = list.findIndex((c) => c.key === "completed");
  list.splice(completed < 0 ? blocked : completed + 1, 0, col);
  return list;
}
