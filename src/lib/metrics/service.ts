/**
 * Service requests — the counts the dashboard, the operations page and the
 * Service Requests page all show, with the page's own tab definitions:
 *
 *   Open               open + in progress           (the page's "Open" tab)
 *   Escalated          escalated                    ("Escalated" tab)
 *   Waiting on client  waiting_customer             ("Waiting on client" tab)
 *   Open on us         open + in progress + escalated — the ball is with us
 *   Overdue            a COMPLAINT not resolved/closed and past its 21-day
 *                      date — the page's `?breached=1`, so a count opens onto
 *                      the same tickets. Other requests carry no deadline
 *                      (removed 2026-12-29): they show how long they are open
 *
 * A ticket about a client follows the client (rm / branch). With no RM or
 * branch restriction, tickets with no client are counted too.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { clientRecordWhere, cleanIds, hasClientFilter, type MetricPeriod, type MetricScope } from "./scope";

export const SR_OPEN = ["open", "in_progress"] as const;
export const SR_ESCALATED = ["escalated"] as const;
export const SR_WAITING_CLIENT = ["waiting_customer"] as const;
export const SR_OPEN_ON_US = ["open", "in_progress", "escalated"] as const;
export const SR_CLOSED = ["resolved", "closed"] as const;

/** A complaint past its 21-day date and not closed — the SR page's `breached` filter. */
export function srOverdueSql(alias = "sr"): SQL {
  const a = sql.raw(alias.replace(/[^a-zA-Z0-9_]/g, ""));
  return sql`${a}.type = 'complaint' AND ${a}.status NOT IN ('resolved', 'closed') AND ${a}.sla_resolution_at < now()`;
}

/** Tenant + the client scope on a service_requests alias `sr` (investor alias `i`, LEFT JOINed). */
export function srWhere(scope: MetricScope): SQL {
  const restricted = cleanIds(scope.rmIds).length || cleanIds(scope.branchIds).length || hasClientFilter(scope);
  // A feedback-form answer is stored as a closed ticket; it is not a request
  // anyone raised, so it is in no count (the list leaves it out too).
  // Unrestricted = every ticket of the firm, exactly as the Service Requests
  // page counts them (it neither joins nor filters on the client).
  return restricted
    ? sql`sr.tenant_id = ${scope.tenantId}::uuid AND sr.type IS DISTINCT FROM 'feedback' AND ${clientRecordWhere(scope, "i")}`
    : sql`sr.tenant_id = ${scope.tenantId}::uuid AND sr.type IS DISTINCT FROM 'feedback'`;
}

export type ServiceRequestCounts = {
  open: number;
  escalated: number;
  waiting: number;
  onUs: number;
  overdue: number;
};

export async function getOpenServiceRequests(tx: Tx, scope: MetricScope): Promise<ServiceRequestCounts> {
  const r = (await tx.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE sr.status IN ('open', 'in_progress'))::int AS open,
      COUNT(*) FILTER (WHERE sr.status = 'escalated')::int AS escalated,
      COUNT(*) FILTER (WHERE sr.status = 'waiting_customer')::int AS waiting,
      COUNT(*) FILTER (WHERE ${srOverdueSql("sr")})::int AS overdue
      FROM service_requests sr LEFT JOIN investors i ON i.id = sr.investor_id
     WHERE ${srWhere(scope)}
  `)).rows[0] as Record<string, number> | undefined;
  const open = Number(r?.open ?? 0);
  const escalated = Number(r?.escalated ?? 0);
  return {
    open,
    escalated,
    waiting: Number(r?.waiting ?? 0),
    onUs: open + escalated,
    overdue: Number(r?.overdue ?? 0),
  };
}

/* ───────────────────────── the service requests card ───────────────────────── */

export type ServiceRequestBreakdown = ServiceRequestCounts & {
  /** Raised / closed in the period (India dates). */
  raised: number;
  closed: number;
  /** Still open on us by request type, biggest first. */
  byType: Array<{ type: string; n: number }>;
};

/**
 * The Service requests card: the backlog (the page's tabs) plus what was raised
 * and closed in the period and which request types the open ones are.
 */
export async function getServiceRequestBreakdown(tx: Tx, scope: MetricScope, period: MetricPeriod): Promise<ServiceRequestBreakdown> {
  const counts = await getOpenServiceRequests(tx, scope);
  const day = (column: string) =>
    sql`(${sql.raw(column)} AT TIME ZONE 'Asia/Kolkata')::date BETWEEN ${period.from}::date AND ${period.to}::date`;
  const r = (await tx.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE ${day("sr.created_at")})::int AS raised,
      COUNT(*) FILTER (WHERE sr.status IN ('resolved', 'closed') AND ${day("COALESCE(sr.resolved_at, sr.updated_at)")})::int AS closed
      FROM service_requests sr LEFT JOIN investors i ON i.id = sr.investor_id
     WHERE ${srWhere(scope)}
  `)).rows[0] as Record<string, number> | undefined;
  const types = (await tx.execute(sql`
    SELECT sr.type, COUNT(*)::int AS n
      FROM service_requests sr LEFT JOIN investors i ON i.id = sr.investor_id
     WHERE ${srWhere(scope)} AND sr.status IN ('open', 'in_progress', 'escalated', 'waiting_customer')
     GROUP BY sr.type ORDER BY COUNT(*) DESC, sr.type LIMIT 6
  `)).rows as Array<{ type: string; n: number }>;
  return {
    ...counts,
    raised: Number(r?.raised ?? 0),
    closed: Number(r?.closed ?? 0),
    byType: types.map((t) => ({ type: String(t.type), n: Number(t.n) })),
  };
}
