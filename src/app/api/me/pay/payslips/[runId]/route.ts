/**
 * GET /api/me/pay/payslips/:runId — one of the caller's own payslips, for the
 * mobile app.
 *
 * The SAME read and access rule as the web page /dashboard/my-pay/[runId]:
 * only from an approved or paid run, only the caller's own row
 * (session.userId), inside withTenant. Read-only.
 *
 * The answer is the payslip the web prints (components/payroll/PayrollShared
 * `Payslip`): the frozen calculation's lines, each with its reason, and its
 * totals — never recalculated. The run's internal working (tax projection,
 * statutory wages, payroll warnings, links) is not sent; the web page does not
 * show it to the employee either.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { payRunItems, payRuns, tenants } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import type { Line, PayResult } from "@/lib/payroll/calc";
import { stateName } from "@/lib/payroll/statutory";

export const dynamic = "force-dynamic";

const lines = (l: Line[] | undefined) => (Array.isArray(l) ? l.map((x) => ({ code: x.code, label: x.label, amount: x.amount, why: x.why })) : []);

export async function GET(_req: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const session = await requireSession();
    const { runId } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(runId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const data = await withTenant(session.tenantId, async (tx) => {
      const [row] = await tx
        .select({ period: payRuns.period, status: payRuns.status, result: payRunItems.result })
        .from(payRunItems)
        .innerJoin(payRuns, eq(payRuns.id, payRunItems.payRunId))
        .where(and(eq(payRunItems.tenantId, session.tenantId), eq(payRunItems.payRunId, runId), eq(payRunItems.userId, session.userId), inArray(payRuns.status, ["approved", "paid"])));
      const [t] = await tx.select({ name: tenants.displayName }).from(tenants).where(eq(tenants.id, session.tenantId));
      return row ? { ...row, firm: t?.name ?? "" } : null;
    });
    if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const result = data.result as unknown as PayResult & { employee?: { name?: string; employeeCode?: string; department?: string; workState?: string } };
    const workState = result.employee?.workState ?? null;
    return NextResponse.json({
      runId,
      period: String(data.period).slice(0, 10),
      status: data.status,
      firm: data.firm,
      employee: {
        name: result.employee?.name ?? session.name ?? "",
        employeeCode: result.employee?.employeeCode ?? null,
        department: result.employee?.department ?? null,
        workState: workState ? stateName(workState) : null,
      },
      payableDays: result.payableDays,
      baseDays: result.baseDays,
      lopDays: result.lopDays,
      earnings: lines(result.earnings),
      deductions: lines(result.deductions),
      employer: lines(result.employer),
      gross: result.gross,
      totalDeductions: result.totalDeductions,
      net: result.net,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
