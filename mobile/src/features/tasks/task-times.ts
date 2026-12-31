/**
 * A firm with `taskTimesFromNow` (We Care): a new task falls due 15 minutes from now, on the entry
 * date, unless the person picks otherwise. The web's rule is src/lib/tasks/task-times.ts.
 */

export const TASK_TIMES_FLAG = "taskTimesFromNow";
const DUE_AFTER_MINUTES = 15;
const IST_MS = 5.5 * 3_600_000;

/** "YYYY-MM-DDTHH:MM" 15 minutes from now on the India clock; on `entryDay` when one other than today is chosen. */
export function dueFromNow(entryDay?: string, now: number = Date.now()): string {
  const due = new Date(now + DUE_AFTER_MINUTES * 60_000 + IST_MS).toISOString().slice(0, 16);
  const today = new Date(now + IST_MS).toISOString().slice(0, 10);
  return entryDay && entryDay !== today ? `${entryDay}T${due.slice(11)}` : due;
}
