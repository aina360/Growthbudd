/**
 * GET /api/reports/equity-team?fy=YYYY-YY&period=YYYY-MM → Equity Team MIS
 *   (+ `months`: the FY month by month up to the "as of" month, for the trend).
 *
 * The Equity desk's figures are the FIRM's (brokerage, firm targets), so a
 * branch-locked head is refused (lib/reports/board/access.ts).
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadEquityTeam, loadEquityMonthly } from "@/lib/equity/service";
import { assertFirmWideReport } from "@/lib/reports/board/access";
import { parseBoardFy, parseBoardMonth } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    assertFirmWideReport(session);
    // Defaults in INDIA time: this FY, the last closed month.
    const fy = parseBoardFy(req.nextUrl.searchParams.get("fy"));
    const period = parseBoardMonth(req.nextUrl.searchParams.get("period"));
    const data = await withTenant(session.tenantId, async (tx) => {
      const report = await loadEquityTeam(tx, fy, period);
      const months = await loadEquityMonthly(tx, fy, period);
      return { ...report, months };
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
