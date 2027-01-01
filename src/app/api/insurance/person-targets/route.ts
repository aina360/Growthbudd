/**
 * PUT /api/insurance/person-targets — people's insurance targets for one month
 * (Insurance Reports → Targets). A row with neither figure goes back to a
 * twelfth of the yearly target.
 *
 * Same gate as the firm's other insurance targets (api/insurance/targets).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { loadMonthTargets, saveMonthTargets } from "@/lib/reports/insurance/targets";

export const dynamic = "force-dynamic";

const Body = z.object({
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  targets: z.array(z.object({ userId: z.string().uuid(), premium: z.number().min(0).max(1e13).nullable(), policies: z.number().int().min(0).max(1e6).nullable() })).max(500),
});

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.dashboard", session.permissions);
    if ((await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.insuranceReports !== true) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Enter amounts of 0 or more." }, { status: 400 });
    const { month, targets } = parsed.data;
    const saved = await withTenant(session.tenantId, async (tx) => {
      const before = await loadMonthTargets(tx, session.tenantId, month);
      const ids = await saveMonthTargets(tx, session.tenantId, month, targets);
      if (ids.length) await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_person_target.set", entityType: "insurance_person_targets", entityId: null,
        before: { month, targets: ids.map((userId) => ({ userId, premium: null, policies: null, ...before.get(userId) })) },
        after: { month, targets: targets.filter((t) => ids.includes(t.userId)) }, ...clientMetaFromHeaders(req.headers),
      });
      return ids.length;
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    return NextResponse.json({ saved });
  } catch (err) {
    return handleApiError(err);
  }
}
