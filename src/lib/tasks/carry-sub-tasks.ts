/**
 * Sub-tasks outlive their task (Shah Financial, 2026-12-25): when a task is
 * completed, each sub-task still open and assigned to someone becomes a task of
 * its own, assigned to that person. Flag subTasksBecomeTasks.
 *
 * Every path that completes a task calls openSubTasksAsTasks AFTER its update,
 * in the same transaction. It only reads tasks that are completed, so calling it
 * for a task that was not completed does nothing.
 *
 * This is a person's own work carried on (like a repeat task), not a new
 * automatic task, so the firm's Automatic tasks tick is not asked.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { v5 as uuidv5 } from "uuid";
import type { Tx } from "@/db/client";
import { tasks, users, subTaskStatus, taskChecklist, type TaskChecklistItem } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { createNotification } from "@/lib/notifications/create";
import { isPastDue } from "@/lib/tasks/due";
import { actAs } from "@/lib/tasks/history";
import { SLA_HOURS_BY_PRIORITY } from "@/lib/tasks/recurrence";

export const SUB_TASK_CARRY_FLAG = "subTasksBecomeTasks";

/** One sub-task always gives the same task id, so it can only be opened once. */
const ID_NAMESPACE = "6f1d0b3a-9a52-4c7e-8f0e-2b7c5a1d9e41";
export const carriedTaskId = (taskId: string, subTaskId: string) => uuidv5(`${taskId}:${subTaskId}`, ID_NAMESPACE);

/** The sub-tasks that must live on: open, assigned, and not yet opened as a task. */
export function subTasksToCarry(meta: unknown): TaskChecklistItem[] {
  return taskChecklist(meta).filter((c) => !!c.assigneeId && subTaskStatus(c) !== "completed" && !c.movedToTaskId);
}

/**
 * The new task's due date, never one already past: the sub-task's action date,
 * else the main task's due date, else today (India). A date with no time is
 * midnight UTC, as the task screens store it.
 */
export function carriedDue(actionDate: string | null | undefined, parentDue: Date | null, now: Date = new Date()): Date {
  if (actionDate && /^\d{4}-\d{2}-\d{2}$/.test(actionDate)) {
    const d = new Date(`${actionDate}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && !isPastDue(d, now)) return d;
  }
  if (parentDue && !isPastDue(parentDue, now)) return parentDue;
  const todayIst = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  return new Date(`${todayIst}T00:00:00Z`);
}

/**
 * Open the waiting sub-tasks of any of `taskIds` that are now completed.
 * `actorUserId` is who completed it (null when a client or a job did): the new
 * task is from them, else from whoever made the main task. Returns how many
 * tasks were opened.
 */
export async function openSubTasksAsTasks(
  tx: Tx,
  input: { tenantId: string; taskIds: string[]; actorUserId: string | null; clientMeta?: Record<string, unknown> },
): Promise<number> {
  const { tenantId, actorUserId } = input;
  if (!input.taskIds.length) return 0;
  const done = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.tenantId, tenantId), inArray(tasks.id, input.taskIds), eq(tasks.status, "completed"), isNull(tasks.deletedAt)));
  const waiting = done.map((task) => ({ task, items: subTasksToCarry(task.meta) })).filter((w) => w.items.length);
  if (!waiting.length) return 0;
  if ((await loadTenantLicense(tenantId)).featureFlags?.[SUB_TASK_CARRY_FLAG] !== true) return 0;

  // Only someone still on the team can be given work.
  const assignees = [...new Set(waiting.flatMap((w) => w.items.map((c) => c.assigneeId!)))];
  const members = new Set(
    (
      await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), inArray(users.id, assignees), inArray(users.status, ["active", "invited"]), isNull(users.deletedAt)))
    ).map((u) => u.id),
  );

  await actAs(tx, actorUserId); // the Timeline credits whoever completed it
  let opened = 0;
  for (const { task, items } of waiting) {
    const moved = new Map<string, string>(); // sub-task id → its own task
    const from = actorUserId ?? task.createdById ?? task.assigneeId;
    for (const item of items) {
      const assigneeId = item.assigneeId!;
      if (!members.has(assigneeId)) continue;
      const id = carriedTaskId(task.id, item.id);
      const title = item.text.trim().slice(0, 200);
      const description = [
        `Sub-task left open when “${task.title}” was completed.`,
        item.text.trim().length > title.length ? item.text.trim() : "",
        item.remark?.trim() ? `Remark: ${item.remark.trim()}` : "",
      ].filter(Boolean).join("\n\n");
      const slaHours = SLA_HOURS_BY_PRIORITY[task.priority] ?? 72;

      const inserted = await tx
        .insert(tasks)
        .values({
          id,
          tenantId,
          subjectType: task.subjectType,
          subjectId: task.subjectId,
          relatedInvestorId: task.relatedInvestorId,
          relatedLeadId: task.relatedLeadId,
          relatedServiceRequestId: task.relatedServiceRequestId,
          relatedMeetingId: task.relatedMeetingId,
          companyContactId: task.companyContactId,
          department: task.department,
          type: "follow_up",
          title: title.length >= 2 ? title : `Sub-task: ${title}`,
          description,
          priority: task.priority,
          status: "open",
          assigneeId,
          createdById: from,
          dueAt: carriedDue(item.actionDate, task.dueAt),
          slaDueAt: new Date(Date.now() + slaHours * 3_600_000),
          meta: { fromSubTask: { taskId: task.id, subTaskId: item.id } },
        })
        .onConflictDoNothing({ target: tasks.id })
        .returning({ id: tasks.id });
      moved.set(item.id, id);
      if (!inserted.length) continue; // already opened; only the mark was lost

      opened++;
      await recordAudit(tx, {
        tenantId,
        actorUserId,
        action: "task.subtask_opened_as_task",
        entityType: "task",
        entityId: id,
        after: { from: task.id, subTaskId: item.id, assigneeId } as any,
        ...input.clientMeta,
      });
      if (assigneeId !== actorUserId) {
        await createNotification(tx, {
          tenantId,
          userId: assigneeId,
          kind: "task.assigned",
          title: `Task assigned: ${title}`,
          body: `Your sub-task on “${task.title}” is now a task of its own`,
          linkUrl: `/dashboard/tasks/${id}`,
          severity: "info",
          meta: { task_id: id, from_task_id: task.id },
        });
      }
    }
    if (!moved.size) continue;
    const meta = (task.meta ?? {}) as Record<string, unknown>;
    await tx
      .update(tasks)
      .set({
        meta: {
          ...meta,
          checklist: taskChecklist(meta).map((c) => (moved.has(c.id) ? { ...c, movedToTaskId: moved.get(c.id) } : c)),
        },
      })
      .where(and(eq(tasks.tenantId, tenantId), eq(tasks.id, task.id)));
  }
  return opened;
}
