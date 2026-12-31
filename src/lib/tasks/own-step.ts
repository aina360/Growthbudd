/**
 * A sub-task given to someone is THEIR work; the task around it is not. Flag
 * subTaskOwnStep (Investment Options, 2026-12-26):
 *
 *  - their step is named in their Tasks list and at the top of the task, with
 *    one Done button; ticking the row finishes the step, never the whole task;
 *  - someone who is on the task ONLY through a sub-task cannot close, reassign
 *    or edit the task itself (a manager with edit rights still can);
 *  - once their steps are done the task leaves their "Assigned to me";
 *  - the task's assignee and creator are told each time a step is finished.
 *
 * Pure — safe for server and client.
 */

import { subTaskStatus, taskChecklist, type TaskChecklistItem } from "@/db/schema/tasks";
import { worksOnTask } from "./collaborators";

export const OWN_STEP_FLAG = "subTaskOwnStep";

type TaskLike = { meta: unknown; assigneeId: string | null; createdById: string | null; collaboratorIds?: unknown };

export function stepsOf(meta: unknown, userId: string): TaskChecklistItem[] {
  return taskChecklist(meta).filter((c) => c.assigneeId === userId);
}

export const openStepsOf = (meta: unknown, userId: string) =>
  stepsOf(meta, userId).filter((c) => subTaskStatus(c) !== "completed");

/** On the task only because a sub-task of it is theirs. */
export function isStepOnly(task: TaskLike, userId: string): boolean {
  return task.createdById !== userId && !worksOnTask(task, userId) && stepsOf(task.meta, userId).length > 0;
}

export function withStatus(c: TaskChecklistItem, done: boolean, at: string): TaskChecklistItem {
  return { ...c, status: done ? "completed" : "in_progress", done, doneAt: done ? at : null };
}

/**
 * What a step-only person may save of the list: their own steps' progress, on
 * top of the list as it stands now. Everything else in what they sent is
 * ignored, so an old copy of the page never undoes a colleague's tick.
 */
export function mergeOwnSteps(current: TaskChecklistItem[], sent: TaskChecklistItem[], userId: string): TaskChecklistItem[] {
  const mine = new Map(sent.map((c) => [c.id, c]));
  return current.map((c) => {
    const next = c.assigneeId === userId ? mine.get(c.id) : undefined;
    return next ? { ...c, status: next.status, done: next.done, doneAt: next.doneAt, remark: next.remark, actionDate: next.actionDate } : c;
  });
}

/** Steps finished between two versions of the list. */
export function newlyDone(before: TaskChecklistItem[], after: TaskChecklistItem[]): TaskChecklistItem[] {
  const was = new Map(before.map((c) => [c.id, subTaskStatus(c)]));
  return after.filter((c) => subTaskStatus(c) === "completed" && was.has(c.id) && was.get(c.id) !== "completed");
}
