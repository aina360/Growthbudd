/**
 * A firm with `taskTimesFromNow` (We Care, 2026-12-31): a new task is entered at this very minute and
 * falls due 15 minutes later, the same day, unless the person picks otherwise; and the time boxes can
 * be typed into as well as picked from. Pure: client-safe. The app's copy of the default is in
 * mobile/src/features/tasks/task-times.ts.
 */

export const TASK_TIMES_FLAG = "taskTimesFromNow";
export const DUE_AFTER_MINUTES = 15;
