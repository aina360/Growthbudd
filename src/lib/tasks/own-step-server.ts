/** The SQL and the notifications behind lib/tasks/own-step.ts. */

import { sql, type SQL } from "drizzle-orm";
import { subTaskStatus, type TaskChecklistItem } from "@/db/schema";
import { createNotification } from "@/lib/notifications/create";
import { subTaskAssignedToSql } from "./scope";
import { loadTenantLicense } from "@/lib/auth/license";
import { OWN_STEP_FLAG, newlyDone, stepsOf } from "./own-step";

/**
 * With the firm's flag, someone given a sub-task joins the task's comments:
 * they can open the task, so they can ask about their part of it there.
 */
export async function onThreadByStep(session: { tenantId: string; userId: string; roles: string[] }, meta: unknown): Promise<boolean> {
  if (!stepsOf(meta, session.userId).length) return false;
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[OWN_STEP_FLAG] === true;
}

/** A sub-task of the task is this person's and still to do. */
export function openStepSql(metaCol: SQL, userId: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${metaCol} -> 'checklist') = 'array' THEN ${metaCol} -> 'checklist' ELSE '[]'::jsonb END) os_c
     WHERE os_c ->> 'assigneeId' = ${userId}
       AND COALESCE(os_c ->> 'status', CASE WHEN os_c ->> 'done' = 'true' THEN 'completed' ELSE 'not_started' END) <> 'completed')`;
}

/**
 * "Assigned to me" through a sub-task. With the firm's flag a task still open
 * leaves the person's list once their steps are done.
 */
export function stepToMeSql(on: boolean, metaCol: SQL, statusCol: SQL, userId: string): SQL {
  const any = subTaskAssignedToSql(metaCol, userId);
  if (!on) return any;
  return sql`(${any} AND (${statusCol} IN ('completed', 'cancelled') OR ${openStepSql(metaCol, userId)}))`;
}

/** Tell the task's assignee and its creator which steps were just finished. */
export async function notifyStepsDone(tx: any, a: {
  tenantId: string; actorId: string; actorName: string;
  task: { id: string; title: string; assigneeId: string | null; createdById: string | null };
  before: TaskChecklistItem[]; after: TaskChecklistItem[];
}): Promise<void> {
  const done = newlyDone(a.before, a.after);
  if (!done.length) return;
  const finished = a.after.filter((c) => subTaskStatus(c) === "completed").length;
  const all = finished === a.after.length;
  const what = done.length === 1 ? done[0].text : `${done.length} sub-tasks`;
  for (const userId of new Set([a.task.assigneeId, a.task.createdById])) {
    if (!userId || userId === a.actorId) continue;
    await createNotification(tx, {
      tenantId: a.tenantId,
      userId,
      kind: "task.subtask_done",
      title: all ? `All sub-tasks done: ${a.task.title}` : `Sub-task done: ${what}`,
      body: all
        ? `${a.actorName} finished “${what}”. The task can be completed now.`
        : `${a.actorName} finished it on “${a.task.title}” · ${finished} of ${a.after.length} done`,
      linkUrl: `/dashboard/tasks/${a.task.id}`,
      severity: "success",
      meta: { task_id: a.task.id, sub_task_ids: done.map((c) => c.id) },
    });
  }
}
