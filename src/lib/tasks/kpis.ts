import { sql } from "drizzle-orm";
import { tasks } from "@/db/schema";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";

/**
 * The Tasks stat-ribbon counts (Open / Due today / Overdue / SLA-at-risk),
 * expressed as reusable aggregate columns. Shared by the web page and the
 * /api/tasks/kpis endpoint so the two can't drift apart. Each caller supplies
 * its own .from()/.leftJoin()/.where() scope; every card pins status='open'.
 */
export const taskKpiSelect = {
  open: sql<number>`count(*) filter (where ${tasks.status} = 'open')::int`,
  today: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.dueAt}::date = current_date)::int`,
  overdue: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.dueAt} < ${TASK_TODAY_START})::int`,
  slaRisk: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.slaDueAt} is not null and ${tasks.slaDueAt} < now() + interval '24 hours')::int`,
} as const;

/**
 * The same four counts over every UNFINISHED task (open, in progress, blocked)
 * — the mobile app's Tasks tab and Home, where "open" means "not done yet".
 * The web page keeps taskKpiSelect.
 */
const UNFINISHED = sql`${tasks.status} in ('open','in_progress','blocked')`;
export const taskKpiSelectUnfinished = {
  open: sql<number>`count(*) filter (where ${UNFINISHED})::int`,
  // The India day, as the list's due=today filter reads it.
  today: sql<number>`count(*) filter (where ${UNFINISHED} and (${tasks.dueAt} AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)::int`,
  overdue: sql<number>`count(*) filter (where ${UNFINISHED} and ${tasks.dueAt} < ${TASK_TODAY_START})::int`,
  slaRisk: sql<number>`count(*) filter (where ${UNFINISHED} and ${tasks.slaDueAt} is not null and ${tasks.slaDueAt} < now() + interval '24 hours')::int`,
  // The app's Upcoming and Completed tabs (the web page's when-tabs).
  upcoming: sql<number>`count(*) filter (where ${UNFINISHED} and (${tasks.dueAt} AT TIME ZONE 'Asia/Kolkata')::date > (now() AT TIME ZONE 'Asia/Kolkata')::date)::int`,
  completed: sql<number>`count(*) filter (where ${tasks.status} = 'completed')::int`,
} as const;

export type TaskKpis = { open: number; today: number; overdue: number; slaRisk: number; upcoming?: number; completed?: number };

export function normalizeTaskKpis(row: any): TaskKpis {
  return {
    open: Number(row?.open ?? 0),
    today: Number(row?.today ?? 0),
    overdue: Number(row?.overdue ?? 0),
    slaRisk: Number(row?.slaRisk ?? 0),
    // Only the unfinished select carries these.
    ...(row?.upcoming != null ? { upcoming: Number(row.upcoming) } : {}),
    ...(row?.completed != null ? { completed: Number(row.completed) } : {}),
  };
}
