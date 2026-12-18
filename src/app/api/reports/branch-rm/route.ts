/**
 * GET /api/reports/branch-rm?kind=<key>&branch=<uuid>&period=YYYY-MM
 *   → { branches, matrix } — branch + RM-wise business matrix for the kind,
 *     computed live from Business Entries / Insurance. If no branch is given,
 *     defaults to the first branch.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { listBranches, loadRmMatrix } from "@/lib/business/rm-matrix";
import { isRmMatrixKey } from "@/lib/business/rm-matrix-config";
import { reportBranchLock } from "@/lib/reports/scope";
import { parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    const kind = req.nextUrl.searchParams.get("kind") ?? "";
    if (!isRmMatrixKey(kind)) {
      return NextResponse.json({ error: "unknown kind" }, { status: 400 });
    }
    // Default: the last closed month in INDIA time.
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"));
    const branchParam = req.nextUrl.searchParams.get("branch") ?? "";

    const data = await withTenant(session.tenantId, async (tx) => {
      // A branch-locked head sees only their own branch (lib/reports/scope.ts).
      const lock = reportBranchLock(session);
      const branchList = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      if (branchList.length === 0) return { branches: [], matrix: null };
      const branchId =
        branchParam && branchList.some((b) => b.id === branchParam) ? branchParam : branchList[0].id;
      const matrix = await loadRmMatrix(tx, kind, branchId, period);
      return { branches: branchList, matrix };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
