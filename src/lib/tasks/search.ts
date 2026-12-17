/**
 * The Tasks search box: the title, the description, the assignee's name, and
 * the name of the client or lead the task is about.
 *
 * One definition for the list, its counts, the export, "Select all" and the
 * app's list, so a search finds the same tasks in all of them.
 *
 * A name matches only where the list would show it: searching must not reveal
 * that a task is about a client or lead outside the viewer's scope.
 *
 * The matching clients and leads are read once (IN), never once per task.
 */

import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { taskInvestor, taskLead } from "@/lib/dashboard/my/window";
import { taskClientVisibleSql, taskLeadVisibleSql } from "@/lib/tasks/scope";

/** For a query whose task table is `tasks`; `assigneeName` is the joined user's name column. */
export async function taskSearchSql(tx: any, session: SessionUser, q: string, assigneeName: SQL): Promise<SQL> {
  const like = `%${q}%`;
  const clientVisible = await taskClientVisibleSql(tx, session, "tasks");
  const leadVisible = await taskLeadVisibleSql(tx, session, "tasks");
  return sql`(tasks.title ILIKE ${like}
    OR tasks.description ILIKE ${like}
    OR ${assigneeName} ILIKE ${like}
    OR (${taskInvestor("tasks")} IN (SELECT qi.id FROM investors qi WHERE qi.tenant_id = ${session.tenantId}::uuid AND qi.name ILIKE ${like})
        AND ${clientVisible})
    OR (${taskLead("tasks")} IN (SELECT ql.id FROM leads ql WHERE ql.tenant_id = ${session.tenantId}::uuid AND ql.name ILIKE ${like})
        AND ${leadVisible}))`;
}
