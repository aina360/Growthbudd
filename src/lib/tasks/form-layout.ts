/**
 * A firm with `taskAssignToLayout` (We Care, 2026-12-31): the Tasks screens call the assignee
 * "Assign To", and New task asks "What needs doing" after the type of task and its table.
 * Pure: client-safe. The app reads the same key.
 */

export const TASK_ASSIGN_TO_FLAG = "taskAssignToLayout";

/** The firm flag `taskClearDescription`: emptying a saved task's Description and saving removes it
 *  (We Care, 2026-12-31). Without it an empty box is not sent, so the old text stays. */
export const TASK_CLEAR_DESCRIPTION_FLAG = "taskClearDescription";
