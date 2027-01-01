/**
 * Changing a task's status from the Tasks list and its Sheet view (We Care, 2026-12-31; flags
 * `taskListStatus` and `taskSheetView`). Both offer exactly what the task page's Status box offers:
 * the plain statuses, or a Financial task's work steps where the firm has them (lib/tasks/work-status).
 * Plain module, safe on both sides.
 */
import {
  WORK_STATUSES, isFinancialTask, workStatusNeedsReason, workStatusOf, type WorkStatusKey,
} from "./work-status";

export const TASK_LIST_STATUS_FLAG = "taskListStatus";
export const TASK_SHEET_FLAG = "taskSheetView";

export const PLAIN_STATUSES = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "blocked", label: "Blocked" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
] as const;

export type StatusChoice = { value: string; label: string };
type TaskLike = { status: string; type?: string | null; meta?: unknown };

/** What the Status box of this task reads now, and what it may be changed to. */
export function statusBoxOf(t: TaskLike, workStatusOn: boolean): { value: string; options: StatusChoice[] } {
  if (!workStatusOn || !isFinancialTask(t)) return { value: t.status, options: [...PLAIN_STATUSES] };
  const value = workStatusOf(t);
  const steps = WORK_STATUSES.map((w) => ({ value: w.key, label: w.label }));
  // "Completed" is no step (Link Approved is how a step completes one): it shows only where it already stands.
  return { value, options: value === "completed" ? [{ value: "completed", label: "Completed" }, ...steps] : steps };
}

const isStep = (v: string): v is WorkStatusKey => WORK_STATUSES.some((w) => w.key === v);

/** The task PATCH body for a status picked in that box. */
export function statusBody(value: string, reason?: string): Record<string, string> {
  if (!isStep(value)) return { status: value };
  return { workStatus: value, ...(workStatusNeedsReason(value) ? { workStatusReason: (reason ?? "").trim() } : {}) };
}

/** Choices that finish or close a task, whichever box they come from. */
export const COMPLETING = new Set<string>(["completed", "link_approved"]);
export const CLOSING = new Set<string>(["cancelled", "link_not_approved", "not_solved", "rejected"]);
