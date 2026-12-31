/**
 * A firm with `taskTimesFromNow` (We Care, 2026-12-31): a new task is entered at this very minute and
 * falls due 15 minutes later, the same day, unless the person picks otherwise; and the time boxes can
 * be typed into as well as picked from. Pure: client-safe. The app's copy of the default is in
 * mobile/src/features/tasks/task-times.ts.
 */

export const TASK_TIMES_FLAG = "taskTimesFromNow";
export const DUE_AFTER_MINUTES = 15;

/**
 * The due value after the person changes Entry: a new Entry TIME leaves Due as it is; a new Entry
 * DATE takes Due to that date, keeping its time. Both are `yyyy-mm-ddTHH:mm` picker values.
 */
export function dueAfterEntryPick(entry: string, previousEntry: string, due: string): string {
  const day = entry.slice(0, 10);
  return day && day !== previousEntry.slice(0, 10) && due ? `${day}${due.slice(10)}` : due;
}
