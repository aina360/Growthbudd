/**
 * GET /api/me/pay/payslips — My pay for the mobile app: the caller's own
 * payslips (approved and paid runs), incentive statements and loans.
 *
 * The SAME reads as the web page /dashboard/my-pay (app/dashboard/my-pay/page.tsx),
 * same filters, same limits — only answered as JSON. Every row is pinned to
 * session.userId inside withTenant, so a person only ever sees their own pay;
 * no capability applies (the web nav shows My pay to everyone). Read-only.
 * Nothing is recalculated here: net, gross and balances are what the run froze.
 */

import { NextResponse } from "next/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { payRunItems, payRuns } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const data = await withTenant(session.tenantId, async (tx) => {
      const slips = await tx
        .select({ runId: payRuns.id, period: payRuns.period, status: payRuns.status, gross: payRunItems.gross, net: payRunItems.net, onHold: payRunItems.onHold })
        .from(payRunItems)
        .innerJoin(payRuns, eq(payRuns.id, payRunItems.payRunId))
        .where(and(eq(payRunItems.tenantId, session.tenantId), eq(payRunItems.userId, session.userId), inArray(payRuns.status, ["approved", "paid"])))
        .orderBy(desc(payRuns.period))
        .limit(36);
      const loans = (await tx.execute(sql`
        SELECT l.id::text AS id, l.kind, l.principal::float AS principal, l.emi::float AS emi, l.status,
               COALESCE((
                 SELECT SUM((x->>'amount')::numeric)
                   FROM pay_run_items i JOIN pay_runs r ON r.id = i.pay_run_id,
                        jsonb_array_elements(COALESCE(i.result->'links'->'loans', '[]'::jsonb)) x
                  WHERE i.tenant_id = l.tenant_id AND i.user_id = l.user_id AND r.status IN ('approved', 'paid')
                    AND i.on_hold = false AND x->>'id' = l.id::text
               ), 0)::float AS recovered
          FROM payroll_loans l
         WHERE l.tenant_id = ${session.tenantId}::uuid AND l.user_id = ${session.userId}::uuid AND l.status <> 'cancelled'
         ORDER BY l.created_at DESC LIMIT 20`)).rows as Array<{ id: string; kind: string; principal: number; emi: number; status: string; recovered: number }>;
      const incentives = (await tx.execute(sql`
        SELECT s.id::text AS id, p.name AS plan, s.period_start::text AS ps, s.period_end::text AS pe, s.amount::float AS amount,
               s.status, s.working->>'summary' AS summary
          FROM incentive_statements s JOIN incentive_plans p ON p.id = s.plan_id
         WHERE s.tenant_id = ${session.tenantId}::uuid AND s.user_id = ${session.userId}::uuid AND s.status <> 'rejected'
         ORDER BY s.period_start DESC LIMIT 12`)).rows as Array<{ id: string; plan: string; ps: string; pe: string; amount: number; status: string; summary: string | null }>;
      return { slips, loans, incentives };
    });
    return NextResponse.json({
      payslips: data.slips.map((s) => ({
        runId: s.runId,
        period: String(s.period).slice(0, 10),
        status: s.status,
        onHold: !!s.onHold,
        gross: s.gross == null ? null : Number(s.gross),
        net: s.net == null ? null : Number(s.net),
      })),
      incentives: data.incentives.map((i) => ({ id: i.id, plan: i.plan, periodStart: i.ps, periodEnd: i.pe, amount: i.amount, status: i.status, summary: i.summary })),
      // Balance exactly as the web shows it: principal less what approved / paid runs recovered.
      loans: data.loans.map((l) => ({ id: l.id, kind: l.kind, principal: l.principal, emi: l.emi, status: l.status, balance: Math.max(0, l.principal - l.recovered) })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
