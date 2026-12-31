/**
 * PUT /api/insurance/report-access — keep an insurance report to named people,
 * or open it to everyone again (null). Whoever manages the firm's users sets it.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { insuranceReportAccess, users } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { loadTenantLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { isAccessKey, loadReportAccess } from "@/lib/reports/insurance/access";

export const dynamic = "force-dynamic";

const Body = z.object({ access: z.record(z.string().max(60), z.array(z.string().uuid()).max(500).nullable()) });

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.users", session.permissions);
    if ((await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.insuranceReports !== true) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Pick the people again." }, { status: 400 });
    const rows = Object.entries(parsed.data.access).filter(([k]) => isAccessKey(k));
    if (!rows.length) return NextResponse.json({ saved: 0 });
    const t = insuranceReportAccess;
    await withTenant(session.tenantId, async (tx) => {
      const before = await loadReportAccess(tx, session.tenantId);
      const named = [...new Set(rows.flatMap(([, ids]) => ids ?? []))];
      const known = new Set(named.length ? (await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, session.tenantId), inArray(users.id, named)))).map((u) => u.id) : []);
      const after: Record<string, string[] | null> = {};
      for (const [reportKey, ids] of rows) {
        const userIds = ids && [...new Set(ids)].filter((x) => known.has(x));
        after[reportKey] = userIds;
        if (userIds === null) await tx.delete(t).where(and(eq(t.tenantId, session.tenantId), eq(t.reportKey, reportKey)));
        else await tx.insert(t).values({ tenantId: session.tenantId, reportKey, userIds }).onConflictDoUpdate({ target: [t.tenantId, t.reportKey], set: { userIds, updatedAt: new Date() } });
      }
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_report_access.set", entityType: "insurance_report_access", entityId: null,
        before: Object.fromEntries(rows.map(([k]) => [k, before.get(k) ?? null])), after, ...clientMetaFromHeaders(req.headers),
      });
    }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });
    return NextResponse.json({ saved: rows.length });
  } catch (err) {
    return handleApiError(err);
  }
}
