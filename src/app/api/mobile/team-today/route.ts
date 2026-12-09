import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/mobile/team-today — the manager's "how is my team's day going":
 * one row per person, today's India day.
 *
 *   clockedIn   clock-in time today (attendance), or null
 *   calls       calls logged today (activities, owner_user_id)
 *   meetings    meetings set for today, not cancelled (rm_id or attendee)
 *   met         of those, completed
 *   overdue     unfinished tasks assigned to them due before today
 *   leads       leads they own that changed today (created or updated)
 *
 * Who is on the team: an owner sees every active person; a branch head their
 * branch; anyone else the people under them in users.reporting_manager_id (any
 * depth). Someone nobody reports to gets an empty team, never the firm.
 */

import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw SQL rows
type Row = Record<string, any>;

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const uid = session.userId;
    const t = session.tenantId;
    const isOwner = session.roles.includes("owner");
    const isBranch = !isOwner && session.roles.includes("branch_head") && !!session.branchId;

    const team = isOwner
      ? sql`SELECT u.id FROM users u WHERE u.tenant_id = ${t}::uuid AND u.status = 'active'`
      : isBranch
      ? sql`SELECT u.id FROM users u WHERE u.tenant_id = ${t}::uuid AND u.status = 'active' AND u.branch_id = ${session.branchId}::uuid`
      : sql`WITH RECURSIVE r AS (
              SELECT u.id FROM users u WHERE u.tenant_id = ${t}::uuid AND u.reporting_manager_id = ${uid}::uuid
              UNION
              SELECT u.id FROM users u JOIN r ON u.reporting_manager_id = r.id WHERE u.tenant_id = ${t}::uuid
            ) SELECT r.id FROM r JOIN users u ON u.id = r.id WHERE u.status = 'active'`;

    const start = sql`(((now() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
    const end = sql`((((now() AT TIME ZONE 'Asia/Kolkata')::date + 1))::timestamp AT TIME ZONE 'Asia/Kolkata')`;

    const people = await withTenant(t, async (tx) => (await tx.execute(sql`
      SELECT u.id, u.name,
        (SELECT min(a.clock_in_at) FROM attendance a WHERE a.tenant_id = ${t}::uuid AND a.employee_user_id = u.id
           AND a.attendance_date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS clocked_in,
        (SELECT count(*)::int FROM activities x WHERE x.tenant_id = ${t}::uuid AND x.owner_user_id = u.id
           AND x.kind = 'call' AND x.occurred_at >= ${start} AND x.occurred_at < ${end}) AS calls,
        (SELECT count(*)::int FROM review_meetings m WHERE m.tenant_id = ${t}::uuid AND m.status <> 'cancelled'
           AND m.meeting_date >= ${start} AND m.meeting_date < ${end}
           AND (m.rm_id = u.id OR COALESCE(m.attendees, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('kind', 'user', 'refId', u.id::text)))) AS meetings,
        (SELECT count(*)::int FROM review_meetings m WHERE m.tenant_id = ${t}::uuid AND m.status = 'completed'
           AND m.meeting_date >= ${start} AND m.meeting_date < ${end}
           AND (m.rm_id = u.id OR COALESCE(m.attendees, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('kind', 'user', 'refId', u.id::text)))) AS met,
        (SELECT count(*)::int FROM tasks k WHERE k.tenant_id = ${t}::uuid AND k.deleted_at IS NULL AND k.assignee_id = u.id
           AND k.status IN ('open','in_progress','blocked') AND k.due_at < ${start}) AS overdue,
        (SELECT count(*)::int FROM leads l WHERE l.tenant_id = ${t}::uuid AND l.owner_id = u.id
           AND l.lost_reason IS DISTINCT FROM '__deleted__' AND l.updated_at >= ${start}) AS leads
      FROM users u
      WHERE u.tenant_id = ${t}::uuid AND u.id IN (${team})
      ORDER BY u.name ASC
      LIMIT 200`)).rows as Row[]);

    const rows = people.map((p) => ({
      id: p.id, name: p.name, clockedIn: p.clocked_in ?? null,
      calls: Number(p.calls) || 0, meetings: Number(p.meetings) || 0, met: Number(p.met) || 0,
      overdue: Number(p.overdue) || 0, leads: Number(p.leads) || 0,
    }));
    const sum = (k: "calls" | "meetings" | "met" | "overdue" | "leads") => rows.reduce((s, r) => s + r[k], 0);
    return NextResponse.json({
      scope: isOwner ? "firm" : isBranch ? "branch" : "team",
      people: rows,
      totals: { people: rows.length, clockedIn: rows.filter((r) => r.clockedIn).length, calls: sum("calls"), meetings: sum("meetings"), met: sum("met"), overdue: sum("overdue"), leads: sum("leads") },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
