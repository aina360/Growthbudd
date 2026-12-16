/**
 * Team Usage (2026-12-16): who is using the CRM. For each active team member —
 * the days they used it, when they were last in, what they did, the work
 * waiting on them, and how complete their client records are. A firm gets its
 * money's worth only when the team works in the CRM; this is where the owner
 * sees whether it does.
 *
 * "Used the CRM on a day" = any sign of them that day: a sign-in, a session
 * that was active (user_sessions.last_seen_at, touched each minute of use) or
 * anything they changed (audit_log). Days are India dates.
 *
 * A record gap is counted exactly as the Clients list filters it (`?rm=&gaps=`,
 * lib/investors/list-filters.ts), so every number opens onto the same rows.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can, primaryRoleLabel } from "@/lib/auth/rbac";
import { isBranchScoped } from "@/lib/leads/access";
import { aliveClient } from "@/lib/metrics/scope";
import { overdueTaskSql } from "@/lib/metrics/tasks";
import { missingDobSql, needsNomineeSql } from "@/lib/investors/type-rules";
import { GAP_KEYS, type GapKey, type UsagePeriod, type UsageRow } from "./types";

export { GAP_KEYS, GAP_LABELS, USAGE_PERIODS, type GapKey, type UsagePeriod, type UsageRow } from "./types";

export type UsageScope = { kind: "firm" } | { kind: "branch"; branchId: string };

/** Firm for the owner (or anyone granted all branches), their branch for a branch head. */
export function teamUsageScope(session: SessionUser): UsageScope | null {
  if (session.roles.includes("owner") || can(session.roles, "dashboard.view.all_branches", session.permissions)) {
    return { kind: "firm" };
  }
  if (isBranchScoped(session) && session.branchId) return { kind: "branch", branchId: session.branchId };
  return null;
}

function gapSql(key: GapKey): SQL {
  switch (key) {
    case "phone":
      return sql`(i.phone IS NULL OR i.phone = '')`;
    case "email":
      return sql`(i.email IS NULL OR i.email = '')`;
    case "pan":
      return sql`(i.pan IS NULL OR i.pan = '')`;
    case "dob":
      return missingDobSql("i");
    case "nominee":
      return needsNomineeSql("i");
  }
}

export type TeamUsage = {
  period: UsagePeriod;
  workingDays: number;
  rows: UsageRow[];
  totals: {
    people: number;
    usedToday: number;
    idle7: number;
    overdue: number;
    clients: number;
    incomplete: number;
  };
};

/** Days in the last `n` (today included) that are not Sundays. */
export function workingDaysIn(n: number, today: Date): number {
  let d = 0;
  for (let k = 0; k < n; k++) {
    const t = new Date(today);
    t.setUTCDate(t.getUTCDate() - k);
    if (t.getUTCDay() !== 0) d++;
  }
  return d;
}

/** India "today" as a UTC-midnight Date (so getUTCDay is the India weekday). */
function istToday(now = new Date()): Date {
  const s = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return new Date(`${s}T00:00:00Z`);
}

export async function loadTeamUsage(tx: Tx, tenantId: string, scope: UsageScope, period: UsagePeriod): Promise<TeamUsage> {
  const t = sql`${tenantId}::uuid`;
  // The window starts at India midnight `period - 1` days ago, so "7 days" is today and the six before.
  const from = sql`(((now() AT TIME ZONE 'Asia/Kolkata')::date - ${period - 1}::int)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const branchWhere = scope.kind === "branch" ? sql`AND u.branch_id = ${scope.branchId}::uuid` : sql``;
  const gapCols = GAP_KEYS.map((k) => sql`count(*) FILTER (WHERE ${gapSql(k)})::int AS ${sql.raw(`gap_${k}`)}`);
  const anyGap = sql.join(GAP_KEYS.map((k) => gapSql(k)), sql` OR `);

  const r = await tx.execute(sql`
    WITH people AS (
      SELECT u.id, u.name, u.roles, u.last_login_at, b.name AS branch_name
        FROM users u
        LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.tenant_id = ${t}
         AND u.deleted_at IS NULL
         AND u.status = 'active'
         AND NOT (u.roles && ARRAY['platform_admin', 'platform_support', 'investor']::text[])
         ${branchWhere}
    ),
    seen AS (
      SELECT s.user_id, s.created_at AS at FROM user_sessions s
       WHERE s.tenant_id = ${t} AND s.created_at >= ${from}
      UNION ALL
      SELECT s.user_id, s.last_seen_at FROM user_sessions s
       WHERE s.tenant_id = ${t} AND s.last_seen_at >= ${from}
      UNION ALL
      SELECT a.actor_user_id, a.at FROM audit_log a
       WHERE a.tenant_id = ${t} AND a.at >= ${from} AND a.actor_type = 'user' AND a.actor_user_id IS NOT NULL
    ),
    days AS (
      SELECT user_id, count(DISTINCT (at AT TIME ZONE 'Asia/Kolkata')::date)::int AS n
        FROM seen GROUP BY user_id
    ),
    changes AS (
      SELECT a.actor_user_id AS user_id, count(*)::int AS n FROM audit_log a
       WHERE a.tenant_id = ${t} AND a.at >= ${from} AND a.actor_type = 'user' AND a.actor_user_id IS NOT NULL
       GROUP BY a.actor_user_id
    ),
    logged AS (
      SELECT ac.owner_user_id AS user_id, count(*)::int AS n FROM activities ac
       WHERE ac.tenant_id = ${t} AND ac.created_at >= ${from} AND ac.owner_user_id IS NOT NULL
       GROUP BY ac.owner_user_id
    ),
    work AS (
      SELECT tk.assignee_id AS user_id,
             count(*) FILTER (WHERE tk.status IN ('open', 'in_progress', 'blocked'))::int AS open_n,
             count(*) FILTER (WHERE ${overdueTaskSql("tk")})::int AS overdue_n,
             max((now() AT TIME ZONE 'Asia/Kolkata')::date - (tk.due_at AT TIME ZONE 'Asia/Kolkata')::date)
               FILTER (WHERE ${overdueTaskSql("tk")})::int AS oldest_days,
             count(*) FILTER (WHERE tk.status = 'completed' AND tk.completed_at >= ${from})::int AS done_n
        FROM tasks tk
       WHERE tk.tenant_id = ${t} AND tk.deleted_at IS NULL AND tk.assignee_id IN (SELECT id FROM people)
       GROUP BY tk.assignee_id
    ),
    book AS (
      SELECT i.rm_id AS user_id, count(*)::int AS clients,
             count(*) FILTER (WHERE ${anyGap})::int AS incomplete,
             ${sql.join(gapCols, sql`, `)}
        FROM investors i
       WHERE i.tenant_id = ${t} AND ${aliveClient("i")} AND i.rm_id IN (SELECT id FROM people)
       GROUP BY i.rm_id
    ),
    last_seen AS (
      SELECT p.id AS user_id,
             GREATEST(
               p.last_login_at,
               (SELECT max(s.last_seen_at) FROM user_sessions s WHERE s.tenant_id = ${t} AND s.user_id = p.id),
               (SELECT max(a.at) FROM audit_log a WHERE a.tenant_id = ${t} AND a.actor_user_id = p.id)
             ) AS at
        FROM people p
    )
    SELECT p.id, p.name, p.roles, p.branch_name,
           ls.at AS last_seen,
           CASE WHEN ls.at IS NULL THEN NULL
                ELSE ((now() AT TIME ZONE 'Asia/Kolkata')::date - (ls.at AT TIME ZONE 'Asia/Kolkata')::date)::int END AS days_since,
           COALESCE(d.n, 0) AS active_days,
           COALESCE(c.n, 0) AS changes,
           COALESCE(l.n, 0) AS logged,
           COALESCE(w.open_n, 0) AS open_tasks,
           COALESCE(w.overdue_n, 0) AS overdue_tasks,
           w.oldest_days,
           COALESCE(w.done_n, 0) AS done_tasks,
           COALESCE(bk.clients, 0) AS clients,
           COALESCE(bk.incomplete, 0) AS incomplete,
           ${sql.join(GAP_KEYS.map((k) => sql`COALESCE(bk.${sql.raw(`gap_${k}`)}, 0) AS ${sql.raw(`gap_${k}`)}`), sql`, `)}
      FROM people p
      LEFT JOIN last_seen ls ON ls.user_id = p.id
      LEFT JOIN days d ON d.user_id = p.id
      LEFT JOIN changes c ON c.user_id = p.id
      LEFT JOIN logged l ON l.user_id = p.id
      LEFT JOIN work w ON w.user_id = p.id
      LEFT JOIN book bk ON bk.user_id = p.id
  `);

  const rows: UsageRow[] = (r.rows as Record<string, unknown>[]).map((x) => {
    const roles = Array.isArray(x.roles) ? (x.roles as string[]) : String(x.roles ?? "").replace(/[{}]/g, "").split(",").filter(Boolean);
    return {
    id: String(x.id),
    name: String(x.name ?? "—"),
    roles,
    role: primaryRoleLabel(roles),
    branch: (x.branch_name as string | null) ?? null,
    lastSeen: x.last_seen ? new Date(x.last_seen as string).toISOString() : null,
    daysSince: x.days_since == null ? null : Number(x.days_since),
    activeDays: Number(x.active_days),
    changes: Number(x.changes),
    logged: Number(x.logged),
    openTasks: Number(x.open_tasks),
    overdueTasks: Number(x.overdue_tasks),
    oldestOverdueDays: x.oldest_days == null ? null : Number(x.oldest_days),
    doneTasks: Number(x.done_tasks),
    clients: Number(x.clients),
    incomplete: Number(x.incomplete),
    gaps: Object.fromEntries(GAP_KEYS.map((k) => [k, Number(x[`gap_${k}`] ?? 0)])) as Record<GapKey, number>,
    };
  });

  // Who needs a word first: not in the CRM longest, then the most overdue work.
  rows.sort(
    (a, b) =>
      (b.daysSince ?? 9999) - (a.daysSince ?? 9999) ||
      b.overdueTasks - a.overdueTasks ||
      a.name.localeCompare(b.name),
  );

  return {
    period,
    workingDays: workingDaysIn(period, istToday()),
    rows,
    totals: {
      people: rows.length,
      usedToday: rows.filter((x) => x.daysSince === 0).length,
      idle7: rows.filter((x) => x.daysSince == null || x.daysSince >= 7).length,
      overdue: rows.reduce((n, x) => n + x.overdueTasks, 0),
      clients: rows.reduce((n, x) => n + x.clients, 0),
      incomplete: rows.reduce((n, x) => n + x.incomplete, 0),
    },
  };
}
