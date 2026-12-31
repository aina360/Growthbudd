/** POST /api/insurance/commissions — add a payin or payout on a policy (rules: lib/insurance/commission/core.ts). */
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { insuranceCommissions } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { CommissionBody, factsOf, mergeCommission } from "@/lib/insurance/commission/core";
import { policyRowOf, requireCommissionFlow, toColumns } from "@/lib/insurance/commission/service";
import { loadViewablePolicy } from "@/lib/insurance/register-access";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    requireCap(session.roles, "insurance.commission.view", session.permissions);
    await requireCommissionFlow(session);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = CommissionBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, { status: 400 });
    const input = parsed.data;
    if (!input.policyId) return NextResponse.json({ error: "Choose the policy." }, { status: 400 });
    const policyId = input.policyId;

    const out = await withTenant(session.tenantId, async (tx) => {
      const policy = await loadViewablePolicy(tx, session, policyId);
      if (!policy) return { error: "That policy was not found.", status: 404 };
      const merged = mergeCommission(input, null, factsOf(policyRowOf(policy)), istToday());
      if ("error" in merged) return { error: merged.error, status: 400 };
      const [row] = await tx.insert(insuranceCommissions).values({
        tenantId: session.tenantId, policyId, policyNumber: policy.policyNumber, insurer: policy.insurer,
        ...toColumns(merged.value), entryDate: istToday(), createdBy: session.userId,
      }).returning({ id: insuranceCommissions.id });
      await recordAudit(tx, {
        tenantId: session.tenantId, actorUserId: session.userId, action: "insurance_commission.create",
        entityType: "insurance_commission", entityId: row.id, after: { ...merged.value, policyNumber: policy.policyNumber },
        ...clientMetaFromHeaders(req.headers),
      });
      return { id: row.id };
    });
    if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
