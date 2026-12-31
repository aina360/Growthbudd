/**
 * One client's insurance in four figures, for the top of the client page:
 * covers in force, what they cost a year, the next renewal and open claims.
 * In force and open claims are the insurance book's own definitions (book.ts);
 * a renewal counts while the policy still renews here, as on the Renewals page.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { CLAIM_OPEN, inList, policyTypeLabel, STATUS_IN_FORCE } from "./book";

export type ClientInsuranceFigures = {
  policies: number; inForce: number; premium: number;
  next: { on: string; days: number; what: string } | null;
  /** Renewals whose day has passed. */
  overdue: number;
  claims: number; openClaims: number;
};

export async function loadClientInsuranceFigures(tx: Tx, tenantId: string, investorId: string): Promise<ClientInsuranceFigures> {
  const t = sql`${tenantId}::uuid`, i = sql`${investorId}::uuid`, today = sql`(now() AT TIME ZONE 'Asia/Kolkata')::date`;
  const due = sql`p.tenant_id = ${t} AND p.investor_id = ${i} AND p.status = 'active' AND p.renews_here`;
  const r = (await tx.execute(sql`
    SELECT p.*, c.*, n.on_day::text AS next_on, n.on_day - ${today} AS next_days, n.policy_type AS next_type
      FROM (SELECT count(*)::int AS policies, count(*) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)}))::int AS in_force,
                   COALESCE(sum(p.annual_premium) FILTER (WHERE p.status IN (${inList(STATUS_IN_FORCE)})), 0) AS premium,
                   count(*) FILTER (WHERE p.status = 'active' AND p.renews_here AND p.next_premium_due_date < ${today})::int AS overdue
              FROM insurance_policies p WHERE p.tenant_id = ${t} AND p.investor_id = ${i}) p
      CROSS JOIN (SELECT count(*)::int AS claims, count(*) FILTER (WHERE COALESCE(k.claim_status, 'empty') IN (${inList(CLAIM_OPEN)}))::int AS open_claims
                    FROM insurance_claims k WHERE k.tenant_id = ${t} AND k.investor_id = ${i}) c
      LEFT JOIN LATERAL (SELECT p.next_premium_due_date AS on_day, p.policy_type FROM insurance_policies p
                          WHERE ${due} AND p.next_premium_due_date >= ${today} ORDER BY p.next_premium_due_date, p.created_at LIMIT 1) n ON TRUE`)).rows[0] as Record<string, unknown>;
  const n = (k: string) => Number(r[k] ?? 0) || 0;
  return {
    policies: n("policies"), inForce: n("in_force"), premium: n("premium"), overdue: n("overdue"), claims: n("claims"), openClaims: n("open_claims"),
    next: r.next_on ? { on: String(r.next_on), days: n("next_days"), what: policyTypeLabel(r.next_type as string | null) } : null,
  };
}

/** "today · Health", "in 12 days · Motor · 1 overdue". */
export function renewalNote(f: Pick<ClientInsuranceFigures, "next" | "overdue">): string {
  const late = f.overdue ? `${f.overdue} overdue` : null;
  if (!f.next) return late ?? "Nothing due";
  const when = f.next.days === 0 ? "today" : f.next.days === 1 ? "tomorrow" : `in ${f.next.days} days`;
  return [when, f.next.what, late].filter(Boolean).join(" · ");
}
