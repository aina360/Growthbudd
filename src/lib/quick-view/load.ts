/**
 * What the side panel on the Leads and Clients lists shows beyond the row:
 * how to reach the person, their tags, the last and next meeting, and the work
 * open on them. SERVER-ONLY. The caller has already checked the record is in
 * the viewer's scope.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { attendeeIs } from "@/lib/review-meetings/attendees";
import { taskIsAbout, taskLead } from "@/lib/dashboard/my/window";
import { familyMeetingOfSql } from "@/lib/review-meetings/family";

export type QuickViewMeeting = { id: string; at: string; title: string };
export type QuickViewTask = { id: string; title: string; dueAt: string | null; assignee: string | null; overdue: boolean };
export type QuickView = {
  phone: string | null;
  email: string | null;
  lastContactAt: string | null;
  tags: string[];
  canTag: boolean;
  canAddTask: boolean;
  lastMeeting: QuickViewMeeting | null;
  nextMeeting: QuickViewMeeting | null;
  tasks: QuickViewTask[];
  openTasks: number;
};

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

export async function loadQuickViewWork(
  tx: Tx,
  tenantId: string,
  subject: { type: "lead" | "investor"; id: string },
): Promise<Pick<QuickView, "lastMeeting" | "nextMeeting" | "tasks" | "openTasks">> {
  const id = sql`${subject.id}::uuid`;
  const about = subject.type === "investor" ? taskIsAbout("t", id) : sql`${taskLead("t")} = ${id}`;
  const taskRows = (await tx.execute(sql`
    SELECT t.id, t.title, t.due_at, u.name AS assignee, count(*) OVER () AS n,
           (t.due_at IS NOT NULL AND (t.due_at AT TIME ZONE 'Asia/Kolkata')::date < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS overdue
      FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
     WHERE t.tenant_id = ${tenantId}::uuid AND ${about} AND t.deleted_at IS NULL AND t.status NOT IN ('completed', 'cancelled')
     ORDER BY t.due_at ASC NULLS LAST, t.created_at DESC LIMIT 8`)).rows as Record<string, unknown>[];

  const mine = subject.type === "investor" ? sql`(m.investor_id = ${id} OR ${familyMeetingOfSql(subject.id)})` : sql`m.lead_id = ${id}`;
  const meetings = (await tx.execute(sql`
    SELECT m.id, m.meeting_date, COALESCE(NULLIF(btrim(m.subject), ''), initcap(replace(m.meeting_type::text, '_', ' '))) AS title,
           (m.status IN ('scheduled', 'confirmed') AND m.meeting_date >= now()) AS ahead, m.status
      FROM review_meetings m
     WHERE m.tenant_id = ${tenantId}::uuid AND (${mine} OR ${attendeeIs(subject.type === "investor" ? "client" : "lead", subject.id)})
       AND m.status IN ('scheduled', 'confirmed', 'completed')
     ORDER BY m.meeting_date DESC LIMIT 200`)).rows as Record<string, unknown>[];
  const pick = (m: Record<string, unknown> | undefined): QuickViewMeeting | null =>
    m ? { id: String(m.id), at: iso(m.meeting_date)!, title: String(m.title ?? "Meeting") } : null;

  return {
    tasks: taskRows.map((t) => ({
      id: String(t.id), title: String(t.title), dueAt: iso(t.due_at), assignee: (t.assignee as string) ?? null, overdue: t.overdue === true,
    })),
    openTasks: Number(taskRows[0]?.n ?? 0),
    lastMeeting: pick(meetings.find((m) => m.status === "completed")),
    nextMeeting: pick(meetings.filter((m) => m.ahead === true).at(-1)),
  };
}
