/**
 * GET /api/reports/net-sales?product=<type|__all__>&period=YYYY-MM&branch=<uuid>
 *   → Gross/Redemption/Net by platform (+ `branches`, `branchId`).
 *
 * `branch` narrows to one branch's business. A branch-locked head always gets
 * their own branch (lib/reports/scope.ts) — the param is ignored.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadNetSalesMatrix } from "@/lib/business/net-sales-matrix";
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
    const product = req.nextUrl.searchParams.get("product") || "mutual_fund";
    const data = await withTenant(session.tenantId, async (tx) => {
      const lock = reportBranchLock(session);
      const branches = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      const branchId = boardBranch(session, req.nextUrl.searchParams.get("branch"), branches);
      const matrix = await loadNetSalesMatrix(tx, product, period, { branchId });
      return { ...matrix, branches, branchId };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
