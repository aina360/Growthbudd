/**
 * GET /api/reports/insurance-claims?period=YYYY-MM&branch=<uuid>
 *   → claims summary (logged / settled / pending / file-not-received).
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadClaimsSummary } from "@/lib/insurance/claims-summary";
import { listBranches } from "@/lib/business/rm-matrix";
import { reportBranchLock } from "@/lib/reports/scope";
import { parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    requireCap(session.roles, "insurance.claims.view", session.permissions);
    // Default: the last closed month in INDIA time.
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"));
    // A branch-locked head always gets their own branch (lib/reports/scope.ts).
    const lock = reportBranchLock(session);
    const branch = lock ?? (req.nextUrl.searchParams.get("branch") || null);

    const data = await withTenant(session.tenantId, async (tx) => {
      const branches = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      const summary = await loadClaimsSummary(tx, period, branch);
      return { branches, ...summary };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
