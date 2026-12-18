/**
 * GET  /api/reports/metric-status?metric=<key>&period=YYYY-MM
 *      → assembled branch-wise metric status (branch value pre-filled live +
 *        editable; targets + external sources carried forward; prior-month
 *        figures for the month-on-month column) + `trend` (saved months) +
 *        `branchLocked`
 * POST /api/reports/metric-status
 *      Body: { metric, period, rows: [{ sourceType, branchId?, name, value, target? }] }
 *
 * A branch-locked head (lib/reports/scope.ts) reads only their branch's row
 * and cannot save: a save REPLACES the whole month's sheet, every branch and
 * external source with it.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadMetricStatus, loadMetricTrend, saveMetricStatus, currentPeriod } from "@/lib/finance/metric-status";
import { isMetricKey } from "@/lib/finance/metric-config";
import { reportBranchLock } from "@/lib/reports/scope";
import { assertFirmWideReport } from "@/lib/reports/board/access";
import { MONTH_RE, parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    const metric = req.nextUrl.searchParams.get("metric") ?? "";
    if (!isMetricKey(metric)) {
      return NextResponse.json({ error: "unknown metric" }, { status: 400 });
    }
    // Default: the current month in INDIA time (as before, on India's clock).
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"), currentPeriod);
    const lock = reportBranchLock(session);
    const data = await withTenant(session.tenantId, async (tx) => {
      const status = await loadMetricStatus(tx, metric, period, { branchId: lock });
      const trend = await loadMetricTrend(tx, metric, period, { branchId: lock });
      return { ...status, trend, branchLocked: !!lock };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const Body = z.object({
  metric: z.string().refine(isMetricKey, "unknown metric"),
  period: z.string().regex(MONTH_RE),
  rows: z
    .array(
      z.object({
        sourceType: z.enum(["branch", "external"]),
        branchId: z.string().uuid().nullable().optional(),
        name: z.string().trim().max(160),
        value: z.number().min(0).max(1_000_000_000),
        target: z.number().min(0).max(1_000_000_000).nullable().optional(),
      })
    )
    .max(500),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    // The save replaces the firm's whole sheet for the month — firm-wide viewers only.
    assertFirmWideReport(session);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const { metric, period, rows } = parsed.data;
    if (!isMetricKey(metric)) return NextResponse.json({ error: "unknown metric" }, { status: 400 });

    const data = await withTenant(session.tenantId, async (tx) => {
      await saveMetricStatus(tx, session.tenantId, metric, period, rows);
      const status = await loadMetricStatus(tx, metric, period);
      const trend = await loadMetricTrend(tx, metric, period);
      return { ...status, trend, branchLocked: false };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
