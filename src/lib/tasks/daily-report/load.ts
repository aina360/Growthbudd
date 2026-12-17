/**
 * The rows behind the daily task report — the only place it reads the database. Firm-wide: only an
 * owner login and the owner's morning email ever see it.
 *
 * A task belongs to a day when it was assigned that day, fell due that day, was completed that day,
 * or a person worked on it that day (an edit, a comment, a file — task_history). Cancelled and
 * deleted tasks are left out.
 */

import { sql } from "drizzle-orm";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";
import {
  buildDailyReport,
  type DailyReport,
  type PendingCount,
  type ReportMember,
  type ReportTaskRow,
} from "./core";

type Tx = { execute: (q: any) => Promise<{ rows: any[] }> };

export type DailyReportData = {
  report: DailyReport;
  firm: { name: string; arn: string | null; logoUrl: string | null; primaryColor: string | null; secondaryColor: string | null };
};

export async function loadDailyReport(tx: Tx, tenantId: string, date: string): Promise<DailyReportData> {
  const start = sql`((${date}::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const end = sql`((${date}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;

  const tasks = await tx.execute(sql`
    SELECT t.id, t.title, t.status,
           t.assignee_id AS "assigneeId",
           t.created_by_id AS "createdById",
           COALESCE(t.entry_date, (t.created_at AT TIME ZONE 'Asia/Kolkata')::date)::text AS "assignedOn",
           (t.due_at AT TIME ZONE 'Asia/Kolkata')::date::text AS "dueOn",
           (t.completed_at AT TIME ZONE 'Asia/Kolkata')::date::text AS "completedOn"
      FROM tasks t
     WHERE t.tenant_id = ${tenantId}::uuid
       AND t.deleted_at IS NULL
       AND t.status <> 'cancelled'
       -- A task entered after that day was not part of it, whatever date it carries.
       AND COALESCE(t.entry_date, (t.created_at AT TIME ZONE 'Asia/Kolkata')::date) <= ${date}::date
       AND (
             COALESCE(t.entry_date, (t.created_at AT TIME ZONE 'Asia/Kolkata')::date) = ${date}::date
          OR (t.due_at >= ${start} AND t.due_at < ${end})
          OR (t.completed_at >= ${start} AND t.completed_at < ${end})
          OR t.id IN (
               SELECT h.task_id FROM task_history h
                WHERE h.tenant_id = ${tenantId}::uuid
                  AND h.actor_user_id IS NOT NULL
                  AND h.at >= ${start} AND h.at < ${end}
             )
           )
  `);

  const members = await tx.execute(sql`
    SELECT u.id, u.name, (u.status = 'active') AS active
      FROM users u
     WHERE u.tenant_id = ${tenantId}::uuid
       AND NOT ('platform_admin' = ANY(u.roles) OR 'investor' = ANY(u.roles))
  `);

  // What is still pending NOW, whatever day it was given.
  const pending = await tx.execute(sql`
    SELECT t.assignee_id AS "memberId",
           count(*)::int AS pending,
           count(*) FILTER (WHERE t.due_at < ${TASK_TODAY_START})::int AS overdue,
           (min(t.due_at) AT TIME ZONE 'Asia/Kolkata')::date::text AS "oldestDueOn"
      FROM tasks t
     WHERE t.tenant_id = ${tenantId}::uuid
       AND t.deleted_at IS NULL
       AND t.status NOT IN ('completed', 'cancelled')
     GROUP BY t.assignee_id
  `);

  const firm = await tx.execute(sql`
    SELECT COALESCE(NULLIF(display_name, ''), legal_name) AS name, arn, logo_url AS "logoUrl",
           primary_color AS "primaryColor", secondary_color AS "secondaryColor"
      FROM tenants WHERE id = ${tenantId}::uuid
  `);

  return {
    report: buildDailyReport(
      date,
      tasks.rows as ReportTaskRow[],
      members.rows as ReportMember[],
      pending.rows as PendingCount[],
    ),
    firm: (firm.rows[0] ?? { name: "", arn: null, logoUrl: null, primaryColor: null, secondaryColor: null }) as DailyReportData["firm"],
  };
}
