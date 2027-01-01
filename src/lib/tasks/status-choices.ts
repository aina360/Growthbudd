/**
 * Changing a task's status from the Tasks list and its Sheet view (We Care, 2026-12-31; flags
 * `taskListStatus` and `taskSheetView`). Both offer exactly what the task page's Status box offers:
 * the plain statuses, or a Financial task's work steps where the firm has them (lib/tasks/work-status).
 * With `taskAllWorkStatus` every other task offers the steps beside Completed and Cancelled:
 * Started stands in for Open, In Process for In Progress, and Blocked is not offered.
 * Plain module, safe on both sides.
 */
import {
  TASK_WORK_STATUS_FLAG, WORK_STATUSES, isFinancialTask, stepShown, workStatusNeedsReason, workStatusOf,
  type WorkStatusKey,
} from "./work-status";

export const TASK_LIST_STATUS_FLAG = "taskListStatus";
export const TASK_SHEET_FLAG = "taskSheetView";
/** Needs `taskFinancialWorkStatus` too (We Care, 2027-01-01). */
export const TASK_ALL_WORK_STATUS_FLAG = "taskAllWorkStatus";

/** Which tasks of the firm have the work steps. */
export type WorkScope = "none" | "financial" | "all";

export function workScopeOf(flags: Record<string, unknown> | null | undefined): WorkScope {
  if (flags?.[TASK_WORK_STATUS_FLAG] !== true) return "none";
  return flags[TASK_ALL_WORK_STATUS_FLAG] === true ? "all" : "financial";
}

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
export function statusBoxOf(t: TaskLike, scope: WorkScope): { value: string; options: StatusChoice[] } {
  const financial = isFinancialTask(t);
  if (scope === "none" || (!financial && scope !== "all")) return { value: t.status, options: [...PLAIN_STATUSES] };
  if (!financial) {
    // The steps, then the plain statuses no step stands for. "Rejected" is Financial's: it shows only where it
    // already stands. Started and In Process are this firm's words for Open and In Progress. Blocked is not
    // offered either: it shows only where the CRM put the task there (a "Need information" question).
    const step = stepShown(t);
    const value = step ?? (t.status === "open" ? "started" : t.status === "in_progress" ? "in_process" : t.status);
    const plain = PLAIN_STATUSES.filter((p) => p.value !== "open" && p.value !== "in_progress" && (p.value !== "blocked" || value === "blocked"));
    const added = WORK_STATUSES.filter((w) => w.key !== "rejected" || step === "rejected").map((w) => ({ value: w.key, label: w.label }));
    return { value, options: [...added, ...plain] };
  }
  const value = workStatusOf(t);
  const steps = WORK_STATUSES.map((w) => ({ value: w.key, label: w.label }));
  // "Completed" is no step (Link Approved is how a step completes one): it shows only where it already stands.
  return { value, options: value === "completed" ? [{ value: "completed", label: "Completed" }, ...steps] : steps };
}

const isStep = (v: string): v is WorkStatusKey => WORK_STATUSES.some((w) => w.key === v);

/** The task PATCH body for a status picked in that box; `was` is what the box read before. */
export function statusBody(value: string, reason?: string, was?: string): Record<string, string | null> {
  // A plain status picked where a step showed takes the step off (In Progress after Link Sent).
  if (!isStep(value)) return { status: value, ...(was && isStep(was) ? { workStatus: null } : {}) };
  return { workStatus: value, ...(workStatusNeedsReason(value) ? { workStatusReason: (reason ?? "").trim() } : {}) };
}

/** Choices that finish or close a task, whichever box they come from. */
export const COMPLETING = new Set<string>(["completed", "link_approved"]);
export const CLOSING = new Set<string>(["cancelled", "link_not_approved", "not_solved", "rejected"]);
