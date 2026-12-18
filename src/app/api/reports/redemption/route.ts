/**
 * GET /api/reports/redemption?period=YYYY-MM&branch=<uuid>
 *   → redemptions grouped Branch → Desk → RM → client (computed live).
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadRedemptionReport } from "@/lib/business/redemption-report";
import { listBranches } from "@/lib/business/rm-matrix";
import { assertClientReportAccess, reportBranchLock } from "@/lib/reports/scope";
import { parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    // Default: the last closed month in INDIA time.
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"));
    // A branch-locked head always gets their own branch (lib/reports/scope.ts).
    const lock = reportBranchLock(session);
    const branch = lock ?? (req.nextUrl.searchParams.get("branch") || null);

    const data = await withTenant(session.tenantId, async (tx) => {
      // Lists clients by name — refused to a viewer limited to their own book.
      await assertClientReportAccess(tx, session);
      const branchList = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      const report = await loadRedemptionReport(tx, period, branch);
      return { branches: branchList, ...report };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
