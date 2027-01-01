/**
 * GET /api/reports/insurance-production?advisor=<uuid>&fy=YYYY-YY&branch=<uuid>
 *   → { branches, advisors, production } — per-advisor insurance production
 *     (Personal + Commercial lines, New/Renewal), computed live.
 *
 * `branch` narrows the advisor list to that branch's people. A branch-locked
 * head always gets their own branch (lib/reports/scope.ts): only its advisors
 * are listed or can be opened.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { listAdvisors, loadAdvisorProduction } from "@/lib/insurance/advisor-production";
import { listBranches } from "@/lib/business/rm-matrix";
import { reportBranchLock } from "@/lib/reports/scope";
import { boardBranch } from "@/lib/reports/board/access";
import { parseBoardFy } from "@/lib/reports/board/periods";
import { ownTypeSql } from "@/lib/insurance/staff-line";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    // Default: this FY in INDIA time.
    const fy = parseBoardFy(req.nextUrl.searchParams.get("fy"));
    const advisorParam = req.nextUrl.searchParams.get("advisor") ?? "";

    const data = await withTenant(session.tenantId, async (tx) => {
      const lock = reportBranchLock(session);
      const branches = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
      const branch = boardBranch(session, req.nextUrl.searchParams.get("branch"), branches);
      const advisors = await listAdvisors(tx, branch);
      if (advisors.length === 0) return { branches, advisors: [], production: null };
      const advisorId = advisorParam && advisors.some((a) => a.id === advisorParam) ? advisorParam : advisors[0].id;
      const production = await loadAdvisorProduction(tx, advisorId, fy, ownTypeSql(session, sql`policy_type`));
      return { branches, advisors, production };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
