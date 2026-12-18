/**
 * Bottlenecks (CEO review S10, 2026-10-24) — where work waits. SERVER-ONLY.
 *
 * Two journeys keep a stage history today:
 *   · Lead → client (lead_stage_history) — the sales SOP AND the client's
 *     onboarding (KYC, UCC, mandate, first transaction)
 *   · Opportunities (blueprint_stage_history, subject_type 'opportunity')
 * A stay is one time a case entered a stage; lib/reports/bottlenecks-core.ts
 * turns the stays into medians, 90th percentiles and the cases stuck longest.
 *
 * Person = the case's owner (leads.owner_id, client_opportunities.owner_id);
 * branch = the lead's branch, or the opportunity's client's branch. What the
 * viewer sees follows the dashboards' rule (resolveDataAccess): firm, branch,
 * their team, or their own.
 *
 * Tasks are the third view: for each task type, how long a task takes from
 * creation to done, how often it is finished late, and what is open now —
 * by the assignee.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { DataAccess } from "@/lib/dashboards/system/access";
import { type Stay } from "./bottlenecks-core";
import { TASK_TODAY_START } from "@/lib/tasks/due-sql";

export const JOURNEYS = {
  leads: { label: "Lead to client", href: (id: string) => `/dashboard/leads/${id}` },
  opportunities: { label: "Opportunities", href: (id: string) => `/dashboard/opportunities/${id}` },
} as const;
export type JourneyKey = keyof typeof JOURNEYS;

/** The scope over an owner column and a branch column. */
function ownerScope(access: DataAccess, ownerCol: string, branchCol: string): SQL {
  if (access.kind === "firm") return sql`TRUE`;
  if (access.kind === "branch") return sql`${sql.raw(branchCol)} = ${access.branchId}::uuid`;
  if (access.kind === "team") return sql`${sql.raw(ownerCol)} = ANY(${`{${access.memberIds.join(",")}}`}::uuid[])`;
  return sql`${sql.raw(ownerCol)} = ${access.userId}::uuid`;
}

/**
 * The report's own filters (2026-11-19). They only ever NARROW the access
 * scope above: `to` ends the period (exclusive; null = up to now), `rmId`
 * keeps one owner / assignee, `branchId` one branch (same columns as the
 * scope). All optional — a caller that passes none gets the old behaviour.
 */
export type BottleneckFilters = { to?: Date | null; rmId?: string | null; branchId?: string | null };

function narrow(f: BottleneckFilters | undefined, ownerCol: string, branchCol: string): SQL {
  const parts: SQL[] = [];
  if (f?.rmId) parts.push(sql`${sql.raw(ownerCol)} = ${f.rmId}::uuid`);
  if (f?.branchId) parts.push(sql`${sql.raw(branchCol)} = ${f.branchId}::uuid`);
  return parts.length ? sql.join(parts, sql` AND `) : sql`TRUE`;
}

/** At most this many stays are read; the page says so when it is reached. */
export const STAY_LIMIT = 50000;

type StayRow = {
  stage_key: string; stage_name: string | null; stage_order: number | null; sla_days: number | null;
  subject_id: string; subject_name: string | null; branch_id: string | null; branch_name: string | null;
  person_id: string | null; person_name: string | null; entered_at: string; exited_at: string | null;
};

const toStay = (journey: JourneyKey) => (r: StayRow): Stay => ({
  journey,
  stageKey: r.stage_key,
  stageName: r.stage_name ?? r.stage_key.replace(/_/g, " "),
  stageOrder: r.stage_order ?? 999,
  slaDays: r.sla_days,
  subjectId: r.subject_id,
  subjectName: r.subject_name,
  branchId: r.branch_id,
  branchName: r.branch_name,
  personId: r.person_id,
  personName: r.person_name,
  enteredAt: new Date(r.entered_at),
  exitedAt: r.exited_at ? new Date(r.exited_at) : null,
});

/**
 * Every stay that ended on or after `from`, plus every stay a still-running
 * case is in now. A case that has finished (won, lost, closed), or sits in a
 * stage with no way onward, is never "waiting" there. (A WON lead is: its
 * onboarding is the way onward, and a won lead whose onboarding never
 * started is exactly the kind of wait this report is for.)
 */
export async function loadStays(
  tx: Tx,
  tenantId: string,
  access: DataAccess,
  journey: JourneyKey,
  from: Date,
  filters?: BottleneckFilters,
): Promise<Stay[]> {
  const fromIso = from.toISOString();
  // A finished stay counts in the period it ENDED in.
  const ended = filters?.to ? sql`AND h.exited_at < ${filters.to.toISOString()}::timestamptz` : sql``;
  if (journey === "leads") {
    const rows = (await tx.execute(sql`
      SELECT h.stage_key, st.stage_name, st.stage_order, st.sla_days,
             l.id::text AS subject_id, l.name AS subject_name,
             b.id::text AS branch_id, b.name AS branch_name,
             u.id::text AS person_id, u.name AS person_name,
             h.entered_at, h.exited_at
        FROM lead_stage_history h
        JOIN lead_blueprint_instances i ON i.id = h.instance_id AND i.tenant_id = h.tenant_id
        JOIN leads l ON l.id = h.lead_id AND l.tenant_id = h.tenant_id
        LEFT JOIN blueprint_stages st ON st.blueprint_id = i.blueprint_id AND st.stage_key = h.stage_key
        LEFT JOIN users u ON u.id = l.owner_id AND u.tenant_id = l.tenant_id
        LEFT JOIN branches b ON b.id = l.branch_id AND b.tenant_id = l.tenant_id
       WHERE h.tenant_id = ${tenantId}::uuid
         AND COALESCE(l.lost_reason, '') <> '__deleted__'
         AND ((h.exited_at >= ${fromIso}::timestamptz ${ended})
              OR (h.exited_at IS NULL AND i.status = 'in_progress' AND i.current_stage_key = h.stage_key
                  AND EXISTS (SELECT 1 FROM blueprint_transitions bt
                               WHERE bt.blueprint_id = i.blueprint_id AND bt.from_stage_key = h.stage_key)))
         AND ${ownerScope(access, "l.owner_id", "l.branch_id")}
         AND ${narrow(filters, "l.owner_id", "l.branch_id")}
       LIMIT ${STAY_LIMIT}
    `)).rows as StayRow[];
    return rows.map(toStay("leads"));
  }
  const rows = (await tx.execute(sql`
    SELECT h.stage_key, st.stage_name, st.stage_order, st.sla_days,
           o.id::text AS subject_id, concat_ws(' — ', inv.name, replace(o.product, '_', ' ')) AS subject_name,
           b.id::text AS branch_id, b.name AS branch_name,
           u.id::text AS person_id, u.name AS person_name,
           h.entered_at, h.exited_at
      FROM blueprint_stage_history h
      JOIN blueprint_instances i ON i.id = h.instance_id AND i.tenant_id = h.tenant_id
      JOIN client_opportunities o ON o.id = h.subject_id AND o.tenant_id = h.tenant_id
      JOIN investors inv ON inv.id = o.investor_id AND inv.tenant_id = o.tenant_id
      LEFT JOIN blueprint_stages st ON st.blueprint_id = i.blueprint_id AND st.stage_key = h.stage_key
      LEFT JOIN users u ON u.id = o.owner_id AND u.tenant_id = o.tenant_id
      LEFT JOIN branches b ON b.id = inv.branch_id AND b.tenant_id = inv.tenant_id
     WHERE h.tenant_id = ${tenantId}::uuid
       AND h.subject_type = 'opportunity'
       AND inv.deleted_at IS NULL
       AND ((h.exited_at >= ${fromIso}::timestamptz ${ended})
            OR (h.exited_at IS NULL AND i.status = 'in_progress' AND i.current_stage_key = h.stage_key
                  AND EXISTS (SELECT 1 FROM blueprint_transitions bt
                               WHERE bt.blueprint_id = i.blueprint_id AND bt.from_stage_key = h.stage_key)))
       AND ${ownerScope(access, "o.owner_id", "inv.branch_id")}
       AND ${narrow(filters, "o.owner_id", "inv.branch_id")}
     LIMIT ${STAY_LIMIT}
  `)).rows as StayRow[];
  return rows.map(toStay("opportunities"));
}

export type TaskTypeStat = {
  type: string;
  done: number;
  medianDays: number | null;
  p90Days: number | null;
  /** Of the finished tasks that had a due date, how many finished after it. */
  late: number;
  withDue: number;
  open: number;
  overdue: number;
};

/**
 * Per task type: time from creation to done, late finishes, and what is open
 * now. Aggregated in SQL (2026-11-19) so no row cap applies: the median is
 * percentile_cont(0.5) — the middle value or the mean of the two middle ones —
 * and the 90th percentile percentile_disc(0.9), the nearest rank: the same
 * maths as bottlenecks-core.
 */
export async function loadTaskTurnaround(tx: Tx, tenantId: string, access: DataAccess, from: Date, filters?: BottleneckFilters): Promise<TaskTypeStat[]> {
  const ended = filters?.to ? sql`AND t.completed_at < ${filters.to.toISOString()}::timestamptz` : sql``;
  const rows = (await tx.execute(sql`
    WITH tk AS (
      SELECT t.type,
             (t.status = 'completed') AS done,
             GREATEST(0, EXTRACT(EPOCH FROM (t.completed_at - t.created_at)) / 86400.0)::float8 AS took,
             t.completed_at, t.due_at
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assignee_id AND u.tenant_id = t.tenant_id
       WHERE t.tenant_id = ${tenantId}::uuid
         AND t.deleted_at IS NULL
         AND ((t.status = 'completed' AND t.completed_at >= ${from.toISOString()}::timestamptz ${ended})
              OR t.status IN ('open', 'in_progress', 'blocked'))
         AND ${ownerScope(access, "t.assignee_id", "u.branch_id")}
         AND ${narrow(filters, "t.assignee_id", "u.branch_id")}
    )
    SELECT type,
           count(*) FILTER (WHERE done)::int AS done,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY took) FILTER (WHERE done) AS median_days,
           percentile_disc(0.9) WITHIN GROUP (ORDER BY took) FILTER (WHERE done) AS p90_days,
           count(*) FILTER (WHERE done AND due_at IS NOT NULL)::int AS with_due,
           count(*) FILTER (WHERE done AND due_at IS NOT NULL AND due_at < (date_trunc('day', completed_at AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'))::int AS late,
           count(*) FILTER (WHERE NOT done)::int AS open,
           count(*) FILTER (WHERE NOT done AND due_at IS NOT NULL AND due_at < ${TASK_TODAY_START})::int AS overdue
      FROM tk
     GROUP BY type
  `)).rows as Array<{
    type: string; done: number; median_days: number | string | null; p90_days: number | string | null;
    with_due: number; late: number; open: number; overdue: number;
  }>;

  const n = (v: number | string | null) => (v == null ? null : Number(v));
  return rows
    .map((r) => ({
      type: r.type, done: Number(r.done), medianDays: n(r.median_days), p90Days: n(r.p90_days),
      late: Number(r.late), withDue: Number(r.with_due), open: Number(r.open), overdue: Number(r.overdue),
    }))
    .sort((a, b) => (b.medianDays ?? -1) - (a.medianDays ?? -1) || b.overdue - a.overdue);
}
