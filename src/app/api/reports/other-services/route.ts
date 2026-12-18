/**
 * GET /api/reports/other-services?period=YYYY-MM&branch=<uuid>
 *   → back-office "other services" counts per type per branch
 *     (+ `branchOptions` for the picker, `branchId`).
 *
 * `branch` keeps one branch's column. A branch-locked head always gets their
 * own branch (lib/reports/scope.ts) — the param is ignored.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadOtherServicesReport } from "@/lib/service/other-services-report";
import { listBranches } from "@/lib/business/rm-matrix";
import { reportBranchLock } from "@/lib/reports/scope";
import { boardBranch } from "@/lib/reports/board/access";
import { parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    // Default: the last closed month in INDIA time.
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"));
    const data = await withTenant(session.tenantId, async (tx) => {
      const lock = reportBranchLock(session);
      const branchOptions = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      const branchId = boardBranch(session, req.nextUrl.searchParams.get("branch"), branchOptions);
      const report = await loadOtherServicesReport(tx, period, { branchId });
      return { ...report, branchOptions, branchId };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
