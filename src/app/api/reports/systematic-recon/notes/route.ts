import { handleApiError } from "@/lib/api/error-handler";
/**
 * PUT /api/reports/systematic-recon/notes — the action and remark the team
 * records against one reconciliation row (flag systematicRecon). The row's
 * client must be one the viewer can see.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAny } from "@/lib/auth/rbac";
import { loadTenantLicense } from "@/lib/auth/license";
import { loadViewableInvestor } from "@/lib/investors/access";
import { SYSTEMATIC_RECON_FLAG, saveReconNote } from "@/lib/reports/systematic-recon";
import { RECON_ACTION_VALUES } from "@/lib/reports/systematic-recon-core";

export const dynamic = "force-dynamic";

const Body = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  rowKey: z.string().min(3).max(600),
  investorId: z.string().uuid(),
  action: z.enum(RECON_ACTION_VALUES).nullable(),
  remark: z.string().trim().max(1000).nullable(),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["investor.view.all", "investor.view.assigned"], session.permissions);
    if ((await loadTenantLicense(session.tenantId)).featureFlags?.[SYSTEMATIC_RECON_FLAG] !== true) {
      return NextResponse.json({ error: "not available" }, { status: 404 });
    }
    const b = Body.parse(await req.json());
    if (!b.rowKey.includes(b.investorId)) return NextResponse.json({ error: "row and client do not match" }, { status: 400 });
    const ok = await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, b.investorId))) return false;
      await saveReconNote(tx, session, { month: b.month, rowKey: b.rowKey, investorId: b.investorId, action: b.action, remark: b.remark || null });
      return true;
    });
    if (!ok) return NextResponse.json({ error: "client not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
