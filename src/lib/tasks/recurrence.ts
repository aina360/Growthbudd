/**
 * Recurring-task chain-on-completion. SERVER-ONLY (writes via a tx).
 *
 * When a recurring task is completed we spawn its next occurrence with the due
 * date advanced by the cadence. Shared by the single-task PATCH and the bulk
 * route so both behave identically — previously only the single PATCH chained,
 * so bulk-completing a recurring task silently ended the series.
 */

import { v4 as uuid } from "uuid";
import { and, eq, gte, isNull } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { taskChecklist, tasks, type Task } from "@/db/schema";
import { recordAudit } from "@/lib/audit";

const IST_MS = 5.5 * 3600_000;
const MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 };

/**
 * Advance a date by one recurrence cadence, on the India calendar. A month
 * without that day takes its last one: 31 January's next is 28 February, not
 * 3 March (which skipped February altogether).
 */
export function advanceDue(base: Date, freq: string): Date {
  const d = new Date(base.getTime() + IST_MS); // India's date and time, read through the UTC getters
  if (freq === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (freq === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (MONTHS[freq]) {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + MONTHS[freq]);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  }
  return new Date(d.getTime() - IST_MS);
}

/**
 * Spawn the next occurrence of a recurring task. Returns the new task id, or
 * null when the task isn't recurring, the next due date is past the optional
 * recurrence end, or the series already goes on: a task completed, reopened and
 * completed again made a second copy of its next one. The caller must only invoke this on a genuine
 * not-completed → completed transition (idempotency is the caller's concern).
 */
export async function spawnNextOccurrence(
  tx: Tx,
  before: Task,
  actorUserId: string,
  clientMeta: Record<string, unknown> = {}
): Promise<string | null> {
  if (!before.recurrence) return null;
  const baseDue = before.dueAt ? new Date(before.dueAt as any) : new Date();
  const nextDue = advanceDue(baseDue, before.recurrence);
  const until = before.recurrenceUntil ? new Date(before.recurrenceUntil as any) : null;
  if (until && nextDue > until) return null;
  const series = before.recurrenceParentId ?? before.id;
  const [goesOn] = await tx.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.tenantId, before.tenantId), eq(tasks.recurrenceParentId, series), gte(tasks.dueAt, nextDue), isNull(tasks.deletedAt)))
    .limit(1);
  if (goesOn) return null;

  // The same sub-tasks for the same people, all still to do.
  const checklist = taskChecklist(before.meta).filter((c) => c?.text).map((c) => ({
    id: uuid(), text: c.text, done: false, status: "not_started" as const,
    ...(c.assigneeId ? { assigneeId: c.assigneeId, assigneeName: c.assigneeName ?? null } : {}),
  }));

  const spawnedId = uuid();
  await tx.insert(tasks).values({
    id: spawnedId,
    tenantId: before.tenantId,
    subjectType: before.subjectType,
    subjectId: before.subjectId,
    relatedInvestorId: before.relatedInvestorId,
    relatedLeadId: before.relatedLeadId,
    relatedServiceRequestId: before.relatedServiceRequestId,
    relatedMeetingId: before.relatedMeetingId,
    companyContactId: before.companyContactId,
    department: before.department,
    type: before.type,
    title: before.title,
    description: before.description,
    priority: before.priority,
    status: "open",
    assigneeId: before.assigneeId,
    collaboratorIds: before.collaboratorIds ?? [],
    createdById: actorUserId,
    dueAt: nextDue,
    recurrence: before.recurrence,
    recurrenceUntil: before.recurrenceUntil,
    recurrenceParentId: series,
    ...(checklist.length ? { meta: { checklist } } : {}),
    // Carry the approval requirement across the series; approval STATE (pending/
    // approved) and reminders deliberately start fresh on each occurrence.
    requiresApproval: before.requiresApproval,
  } as any);

  await recordAudit(tx, {
    tenantId: before.tenantId,
    actorUserId,
    action: "task.recurrence_spawn",
    entityType: "task",
    entityId: spawnedId,
    after: { from: before.id, dueAt: nextDue.toISOString(), recurrence: before.recurrence } as any,
    ...clientMeta,
  });

  return spawnedId;
}
