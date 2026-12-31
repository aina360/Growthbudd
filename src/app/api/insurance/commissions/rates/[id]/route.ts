/** PATCH / DELETE /api/insurance/commissions/rates/[id] — change or remove an agreed rate (maySetRates). Commissions already made keep theirs. */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { insuranceCommissionRates } from "@/db/schema";
import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { RateBody } from "@/lib/insurance/commission/core";
import { maySetRates, rateColumns, RATE_EXISTS, RATES_REFUSED, requireCommissionFlow, toRate } from "@/lib/insurance/commission/service";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };
const one = (tenantId: string, id: string) => and(eq(insuranceCommissionRates.id, id), eq(insuranceCommissionRates.tenantId, tenantId));

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    if (!maySetRates(session)) return NextResponse.json({ error: RATES_REFUSED }, { status: 403 });
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = RateBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the rate." }, { status: 400 });
    const found = await withTenant(session.tenantId, async (tx) => {
      const [before] = await tx.select().from(insuranceCommissionRates).where(one(session.tenantId, id)).limit(1);
      if (!before) return false;
      const [after] = await tx.update(insuranceCommissionRates).set({ ...rateColumns(parsed.data), updatedAt: new Date() }).where(one(session.tenantId, id)).returning();
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission_rate.update",
        entityType: "insurance_commission_rate", entityId: id, before: toRate(before), after: toRate(after), ...clientMetaFromHeaders(req.headers),
      });
      return true;
    });
    return found ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That rate was not found." }, { status: 404 });
  } catch (err) {
    if (isUniqueViolation(err, "insurance_commission_rates_unique")) return NextResponse.json({ error: RATE_EXISTS }, { status: 409 });
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    if (!maySetRates(session)) return NextResponse.json({ error: RATES_REFUSED }, { status: 403 });
    await assertActiveLicense(session.tenantId, session.roles);
    const found = await withTenant(session.tenantId, async (tx) => {
      const [row] = await tx.delete(insuranceCommissionRates).where(one(session.tenantId, id)).returning();
      if (!row) return false;
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission_rate.delete",
        entityType: "insurance_commission_rate", entityId: id, before: toRate(row), ...clientMetaFromHeaders(req.headers),
      });
      return true;
    });
    return found ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That rate was not found." }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
