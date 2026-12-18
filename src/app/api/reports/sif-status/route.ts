/**
 * GET  /api/reports/sif-status?fy=YYYY-YY&branch=<uuid>  → SIF Target-vs-Actual roll-up
 *      (+ `months`: SIF booked month by month, `branches`, `branchId`)
 * POST /api/reports/sif-status              → save targets
 *      Body: { fiscalYear, targets: [{ scopeType: 'branch'|'desk', scopeId, target }], branch? }
 *
 * `branch` narrows to one branch's rows. A branch-locked head always gets
 * their own branch (lib/reports/scope.ts), and a save from them writes only
 * the targets of their branch and its desks — any other scope is dropped.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant, type Tx } from "@/db/client";
import { requireSession, type SessionUser } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { handleApiError } from "@/lib/api/error-handler";
import { loadSifMonthly, loadSifStatus, saveSifTargets, sifScopesOfBranch } from "@/lib/business/sif-status";
import { listBranches } from "@/lib/business/rm-matrix";
import { reportBranchLock } from "@/lib/reports/scope";
import { boardBranch } from "@/lib/reports/board/access";
import { FY_RE, parseBoardFy } from "@/lib/reports/board/periods";

export const dynamic = "force-dynamic";

async function view(tx: Tx, session: SessionUser, fy: string, requested: string | null | undefined) {
  const lock = reportBranchLock(session);
  const branches = (await listBranches(tx)).filter((b) => !lock || b.id === lock);
  const branchId = boardBranch(session, requested, branches);
  const status = await loadSifStatus(tx, fy, { branchId });
  const months = await loadSifMonthly(tx, fy, { branchId });
  return { ...status, months, branches, branchId };
}

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    // Default: this FY in INDIA time.
    const fy = parseBoardFy(req.nextUrl.searchParams.get("fy"));
    const data = await withTenant(session.tenantId, (tx) => view(tx, session, fy, req.nextUrl.searchParams.get("branch")));
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const Body = z.object({
  fiscalYear: z.string().regex(FY_RE),
  targets: z
    .array(
      z.object({
        scopeType: z.enum(["branch", "desk"]),
        scopeId: z.string().uuid(),
        target: z.number().min(0).max(1e15),
      })
    )
    .max(500),
  /** The board's branch filter, so the reply shows the same rows. */
  branch: z.string().uuid().nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["reports.business", "reports.manage"], session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
    }
    const { fiscalYear, targets, branch } = parsed.data;
    const data = await withTenant(session.tenantId, async (tx) => {
      const lock = reportBranchLock(session);
      let allowed = targets;
      if (lock) {
        const mine = await sifScopesOfBranch(tx, lock);
        allowed = targets.filter((t) => mine.has(t.scopeId));
      }
      await saveSifTargets(tx, session.tenantId, fiscalYear, allowed);
      return view(tx, session, fiscalYear, branch);
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
