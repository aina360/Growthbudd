/**
 * PUT /api/insurance/week-targets — the Weekly Meeting's targets from one week
 * onwards. An empty value ends the target before it from that week, so a
 * renewal row goes back to the premium falling due.
 *
 * Same gate as the firm's other insurance targets (api/insurance/targets).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { insuranceWeekTargets } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { mondayOf, targetKeys } from "@/lib/reports/insurance/weekly";

export const dynamic = "force-dynamic";

const Body = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  targets: z.record(z.string().max(60), z.number().min(0).max(1e13).nullable()),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.dashboard", session.permissions);
    if ((await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.insuranceReports !== true) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Enter amounts of 0 or more." }, { status: 400 });
    const { weekStart, targets } = parsed.data, keys = targetKeys();
    if (Number.isNaN(Date.parse(weekStart)) || mondayOf(weekStart) !== weekStart) return NextResponse.json({ error: "Pick a week." }, { status: 400 });
    const rows = Object.entries(targets).filter(([k]) => keys.has(k));
    if (!rows.length) return NextResponse.json({ saved: 0 });
    await withTenant(session.tenantId, async (tx) => {
      for (const [rowKey, target] of rows) {
        const value = target === null ? null : String(target);
        await tx.insert(insuranceWeekTargets).values({ tenantId: session.tenantId, weekStart, rowKey, target: value }).onConflictDoUpdate({
          target: [insuranceWeekTargets.tenantId, insuranceWeekTargets.rowKey, insuranceWeekTargets.weekStart], set: { target: value, updatedAt: new Date() },
        });
      }
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_week_target.set", entityType: "insurance_week_targets", entityId: null,
        after: { weekStart, ...Object.fromEntries(rows) }, ...clientMetaFromHeaders(req.headers),
      });
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    return NextResponse.json({ saved: rows.length });
  } catch (err) {
    return handleApiError(err);
  }
}
