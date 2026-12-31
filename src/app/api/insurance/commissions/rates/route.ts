/**
 * GET  /api/insurance/commissions/rates — the agreed rates, for anyone who sees commission.
 * POST /api/insurance/commissions/rates — add one (maySetRates).
 */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { insuranceCommissionRates } from "@/db/schema";
import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { RateBody } from "@/lib/insurance/commission/core";
import { listRates, maySetRates, rateColumns, RATE_EXISTS, RATES_REFUSED, requireCommissionFlow, toRate } from "@/lib/insurance/commission/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    const rates = await withTenant(session.tenantId, async (tx) => (await listRates(tx, session.tenantId)).map(toRate));
    return NextResponse.json({ rates, canEdit: maySetRates(session) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    if (!maySetRates(session)) return NextResponse.json({ error: RATES_REFUSED }, { status: 403 });
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = RateBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the rate." }, { status: 400 });
    const id = await withTenant(session.tenantId, async (tx) => {
      const [row] = await tx.insert(insuranceCommissionRates)
        .values({ tenantId: session.tenantId, ...rateColumns(parsed.data), createdBy: session.userId }).returning();
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission_rate.create",
        entityType: "insurance_commission_rate", entityId: row.id, after: toRate(row), ...clientMetaFromHeaders(req.headers),
      });
      return row.id;
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    if (isUniqueViolation(err, "insurance_commission_rates_unique")) return NextResponse.json({ error: RATE_EXISTS }, { status: 409 });
    return handleApiError(err);
  }
}
