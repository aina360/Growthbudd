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
