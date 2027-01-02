import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/mobile/day-summary?date=YYYY-MM-DD
 *
 * The app Home's "My day" card: counts for ONE India day (yesterday, today or
 * tomorrow — any date is accepted) of the VIEWER'S OWN work, for every role —
 * the same rule as /api/dashboard/my-day (2026-12-05), so the card agrees with
 * the plan and with the Tasks tab's To me. The team's day is Team today.
 * Meetings are the ones the person sees in the Meetings list (2027-01-02).
 *
 *   tasks.completed     tasks completed that day (completed_at)
 *   tasks.pending       open tasks due that day
 *   tasks.overdue       open tasks due before that day (today only; else null)
 *   meetings.scheduled  meetings set for that day, not cancelled
 *   meetings.completed  of those, completed
 *   meetings.due        of those, still to be held (today: still to come)
 *   meetings.overdue    still open and already past, any day (today only; else null)
 *   leads.new           leads created that day
 *   leads.followups     open leads whose next follow-up falls that day
 *   calls.logged        calls logged that day
 *
 * The day is the India day, whatever the database's own time zone is. Each
 * count is its tile's rule (lib/mobile/day-list), and so is the list it opens.
 */

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { dayTileSql, isDay, type DayTile } from "@/lib/mobile/day-list";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw SQL rows
type Row = Record<string, any>;

export const dynamic = "force-dynamic";

function indiaToday(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const raw = req.nextUrl.searchParams.get("date");
    const today = indiaToday();
    const date = raw && isDay(raw) ? raw : today;
    const isToday = date === today;

    const data = await withTenant(
      session.tenantId,
      async (tx) => {
        const count = async (tile: DayTile): Promise<number | null> => {
          try {
            const from = tile.startsWith("tasks_") ? "tasks" : tile.startsWith("leads_") ? "leads" : tile.startsWith("meetings_") ? "review_meetings" : "activities";
            const r = (await tx.execute(sql`SELECT count(*) AS n FROM ${sql.raw(from)} x
              WHERE x.tenant_id = ${session.tenantId}::uuid AND ${await dayTileSql(tx, session, tile, date, "x")}`)).rows as Row[];
            const n = Number(r[0]?.n);
            return Number.isFinite(n) ? n : null;
          } catch {
            return null;
          }
        };
        const [tasksCompleted, tasksPending, tasksOverdue, mScheduled, mCompleted, mDue, mOverdue, leadsNew, leadsFollowups, calls] = await Promise.all([
          count("tasks_completed"), count("tasks_pending"), isToday ? count("tasks_overdue") : null,
          count("meetings_scheduled"), count("meetings_completed"), count("meetings_due"), isToday ? count("meetings_overdue") : null,
          count("leads_new"), count("leads_followups"), count("calls_logged"),
        ]);

        return {
          tasks: { completed: tasksCompleted, pending: tasksPending, overdue: tasksOverdue },
          meetings: { scheduled: mScheduled, completed: mCompleted, due: mDue, overdue: mOverdue },
          leads: { new: leadsNew, followups: leadsFollowups },
          calls: { logged: calls },
        };
      },
      { userId: session.userId, branchId: session.branchId, roles: session.roles }
    );

    return NextResponse.json({ date, today, scope: "me", ...data });
  } catch (err: any) {
    return handleApiError(err);
  }
}
