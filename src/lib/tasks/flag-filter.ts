/**
 * The task list's Flags filter — one rule for the web page, GET /api/tasks and
 * its counts (/api/tasks/kpis), so the phone's list is the web's.
 */

import { eq, sql, type SQL } from "drizzle-orm";
import { tasks } from "@/db/schema";
import { escalatedToSql } from "@/lib/tasks/escalation-ladder";

export const TASK_FLAGS = [
  "awaiting_my_reply", "escalated_to_me", "awaiting_info", "requires_approval", "recurring", "has_attachments",
] as const;

/** One condition per flag chosen (all must hold). Unknown words are ignored. */
export function taskFlagConds(flags: string[], userId: string): SQL[] {
  const out: SQL[] = [];
  if (flags.includes("requires_approval")) out.push(eq(tasks.requiresApproval, true));
  // "Need information" (lib/tasks/info-request): waiting on me / waiting on anyone.
  if (flags.includes("awaiting_my_reply")) out.push(sql`${tasks.meta}->'infoRequest'->>'askedToId' = ${userId}`);
  if (flags.includes("escalated_to_me")) out.push(escalatedToSql("tasks", userId));
  if (flags.includes("awaiting_info")) out.push(sql`${tasks.meta} ? 'infoRequest'`);
  if (flags.includes("recurring")) out.push(sql`tasks.recurrence is not null`);
  if (flags.includes("has_attachments"))
    out.push(sql`EXISTS (SELECT 1 FROM task_attachments a WHERE a.task_id = tasks.id AND a.deleted_at IS NULL)`);
  return out;
}
