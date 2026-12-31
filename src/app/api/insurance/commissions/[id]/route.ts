/**
 * PATCH  /api/insurance/commissions/[id] — change a commission; { status } alone marks it received / paid.
 * DELETE /api/insurance/commissions/[id] — remove it (also needs "Delete records": src/middleware.ts).
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { insuranceCommissions } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { CommissionBody, factsOf, mergeCommission, type CommissionValues } from "@/lib/insurance/commission/core";
import { loadCommission, policyRowOf, requireCommissionFlow, toColumns, toValues } from "@/lib/insurance/commission/service";
import { loadViewablePolicy } from "@/lib/insurance/register-access";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = CommissionBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
    const input = parsed.data;

    const out = await withTenant(session.tenantId, async (tx) => {
      const row = await loadCommission(tx, session, id);
      if (!row) return { error: "That commission was not found.", status: 404 };
      const moved = !!input.policyId && input.policyId !== row.policyId;
      const policy = moved ? await loadViewablePolicy(tx, session, input.policyId!) : null;
      if (moved && !policy) return { error: "That policy was not found.", status: 404 };
      const before = toValues(row);
      const merged = mergeCommission(input, before, policy && factsOf(policyRowOf(policy)), istToday());
      if ("error" in merged) return { error: merged.error, status: 400 };
      const after = merged.value;
      const dueMoved = after.dueOn !== before.dueOn || (after.status === "pending" && before.status !== "pending");
      await tx.update(insuranceCommissions).set({
        ...toColumns(after), updatedAt: new Date(),
        ...(policy ? { policyId: policy.id, policyNumber: policy.policyNumber, insurer: policy.insurer } : {}),
        // Set by hand: the policy coming back no longer decides it. A new due date may alert again.
        ...(after.status !== before.status ? { cancelledWithPolicy: false } : {}),
        ...(dueMoved ? { overdueAlertedAt: null } : {}),
      }).where(and(eq(insuranceCommissions.id, id), eq(insuranceCommissions.tenantId, session.tenantId)));
      const keys = (Object.keys(after) as Array<keyof CommissionValues>).filter((k) => after[k] !== before[k]);
      const only = (v: CommissionValues) => Object.fromEntries(keys.map((k) => [k, v[k]]));
      if (keys.length || policy) {
        await recordAudit(tx, {
          tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission.update",
          entityType: "insurance_commission", entityId: id,
          before: { ...only(before), ...(policy ? { policyNumber: row.policyNumber } : {}) },
          after: { ...only(after), ...(policy ? { policyNumber: policy.policyNumber } : {}) },
          ...clientMetaFromHeaders(req.headers),
        });
      }
      return { ok: true };
    });
    if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    await assertActiveLicense(session.tenantId, session.roles);
    const found = await withTenant(session.tenantId, async (tx) => {
      const row = await loadCommission(tx, session, id);
      if (!row) return false;
      await tx.delete(insuranceCommissions).where(and(eq(insuranceCommissions.id, id), eq(insuranceCommissions.tenantId, session.tenantId)));
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission.delete",
        entityType: "insurance_commission", entityId: id, before: { ...toValues(row), policyId: row.policyId, policyNumber: row.policyNumber },
        ...clientMetaFromHeaders(req.headers),
      });
      return true;
    });
    return found ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That commission was not found." }, { status: 404 });
  } catch (err) {
    return handleApiError(err);
  }
}
