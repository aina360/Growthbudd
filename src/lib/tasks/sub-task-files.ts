/**
 * A person with a sub-task on a task opens the task and updates their step, but
 * the attachments API only knew the assignee, the collaborators and the
 * creator, so their Attachments list came back empty
 * (Investment Options, 2026-12-04). Flag subTaskAttachments.
 */
import { taskChecklist } from "@/db/schema/tasks";
import { loadTenantLicense } from "@/lib/auth/license";

export const SUB_TASK_FILES_FLAG = "subTaskAttachments";

export function hasSubTask(meta: unknown, userId: string): boolean {
  return taskChecklist(meta).some((c) => c.assigneeId === userId);
}

export async function subTaskOpensFiles(session: { tenantId: string; userId: string }, meta: unknown): Promise<boolean> {
  return hasSubTask(meta, session.userId)
    && (await loadTenantLicense(session.tenantId)).featureFlags?.[SUB_TASK_FILES_FLAG] === true;
}

/**
 * Files on a sub-task (2026-12-18): a file may name the sub-task it was attached
 * to (task_attachments.sub_task_id). The person a sub-task is assigned to always
 * attaches to, lists and downloads the files of THEIR sub-tasks — that needs no
 * flag; the whole task's files stay behind subTaskOpensFiles as before.
 */
export function mySubTaskIds(meta: unknown, userId: string): string[] {
  return taskChecklist(meta).filter((c) => c.assigneeId === userId).map((c) => c.id);
}

/** The sub-task with this id on the task, if it is still there. */
export function findSubTask(meta: unknown, subTaskId: string) {
  return taskChecklist(meta).find((c) => c.id === subTaskId) ?? null;
}
