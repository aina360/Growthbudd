import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/mobile/approvals — the app's Approvals inbox: everything waiting on
 * the VIEWER'S decision, in one list: tasks awaiting sign-off, requested leave
 * and submitted reimbursement claims, oldest first.
 *
 * The queries and who-may-decide rules are in lib/approvals/load.ts, shared
 * with the CRM's /dashboard/approvals. The live app reads this shape
 * ({ tasks, leave, claims, total }): do not change it. `corrections` (attendance)
 * came later and is outside `total`; null says it could not be read.
 */

import { NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadCoreApprovals, loadMobileCorrections } from "@/lib/approvals/load";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    const data = await withTenant(session.tenantId, (tx) => loadCoreApprovals(tx, session, "mobile"));
    // Its own transaction: a failure here must not cost the rest of the inbox.
    const corrections = await withTenant(session.tenantId, (tx) => loadMobileCorrections(tx, session)).catch(() => null);
    return NextResponse.json({ ...data, corrections, total: data.tasks.length + data.leave.length + data.claims.length });
  } catch (err) {
    return handleApiError(err);
  }
}
