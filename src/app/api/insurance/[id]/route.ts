import { handleApiError } from "@/lib/api/error-handler";
/**
 * Single-insurance-policy endpoints.
 *   GET    /api/insurance/[id]
 *   PATCH  /api/insurance/[id]
 *   DELETE /api/insurance/[id]    (soft = status='cancelled')
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { policyForViewer, seesCommission } from "@/lib/insurance/privacy";
import { require as requireCap } from "@/lib/auth/rbac";
import { loadViewablePolicy, registerSeesAll } from "@/lib/insurance/register-access";
import { policySaved } from "@/lib/insurance/commission/service";
import { keepFiles } from "@/lib/insurance/policy-care/core";
import { assertOwner, closeRenewed, linkRenewed, policyCareOn } from "@/lib/insurance/policy-care/service";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import {
  insurancePolicies,
  investors,
  POLICY_STATUSES,
  POLICY_TYPES,
  PREMIUM_FREQUENCIES,
  users,
} from "@/db/schema";
import { assertOwnType } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const Patch = z
  .object({
    /** The edit form sends the client back; a saved policy stays with them. */
    investorId: z.string().uuid().optional(),
    policyNumber: z.string().max(60).optional(),
    insurer: z.string().min(1).max(120).optional(),
    planName: z.string().min(1).max(200).optional(),
    policyType: z.enum(POLICY_TYPES).optional(),
    livesCovered: z.number().int().min(1).max(9999).optional(),
    sumAssured: z.number().min(0).optional(),
    annualPremium: z.number().min(0).optional(),
    premiumFrequency: z.enum(PREMIUM_FREQUENCIES).optional(),
    premiumPayingTermYears: z.number().int().min(0).max(150).optional(),
    policyTermYears: z.number().int().min(0).max(150).optional(),
    policyStartDate: z.string().optional(),
    riskCoverStartDate: z.string().optional(),
    maturityDate: z.string().optional(),
    lastPremiumDate: z.string().optional(),
    nextPremiumDueDate: z.string().optional(),
    gracePeriodDays: z.number().int().min(0).max(180).optional(),
    nomineeName: z.string().max(120).optional(),
    nomineeRelation: z.string().max(40).optional(),
    nomineeDob: z.string().optional(),
    nomineeShare: z.number().int().min(0).max(100).optional(),
    riders: z.array(z.any()).optional(),
    documents: z.array(z.object({ name: z.string(), url: z.string() })).optional(),
    details: z.record(z.any()).optional(),
    remarks: z.string().max(8000).optional(),
    lapseReason: z.string().max(300).optional(),
    surrenderValue: z.number().min(0).optional(),
    commissionPaisa: z.number().min(0).optional(),
    status: z.enum(POLICY_STATUSES).optional(),
    /** The policy's owner (flag insurancePolicyCare; someone who sees every policy). */
    soldByUserId: z.string().uuid().optional(),
    /** The client's policy this one renews, when nobody had said (flag insurancePolicyCare). */
    renewedFromId: z.string().uuid().optional(),
  })
  .strict();

/** The stored values of the fields that were sent and differ, plus the status and plan. */
function changedFrom(before: Record<string, any>, sent: Record<string, any>) {
  const same = (a: unknown, b: unknown) => (a == null && b === "") || String(a ?? "") === String(b ?? "") || (a != null && b !== "" && Number(a) === Number(b));
  const out: Record<string, unknown> = { status: before.status, planName: before.planName };
  for (const k of Object.keys(sent)) {
    if (k === "details") {
      const was = (before.details ?? {}) as Record<string, unknown>, now = sent.details as Record<string, unknown>;
      const diff = Object.fromEntries([...new Set([...Object.keys(was), ...Object.keys(now)])].filter((d) => JSON.stringify(was[d] ?? null) !== JSON.stringify(now[d] ?? null)).map((d) => [d, was[d] ?? null]));
      if (Object.keys(diff).length) out.details = diff;
    } else if (typeof sent[k] !== "object" && !same(before[k], sent[k])) out[k] = before[k] ?? null;
  }
  return out;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.view", session.permissions);
    const seesAll = registerSeesAll(session);
    const row = await withTenant(session.tenantId, async (tx) => {
      // Own book unless a manager, and the client in scope (404 otherwise).
      const p = await loadViewablePolicy(tx, session, id);
      if (!p) return null;

      const inv = (
        await tx
          .select({ name: investors.name, rmId: investors.rmId })
          .from(investors)
          .where(eq(investors.id, p.investorId))
          .limit(1)
      )[0];

      // Non-managers only see policies for their clients OR that they sold.
      if (!seesAll && p.soldByUserId !== session.userId && inv?.rmId !== session.userId) return null;

      return {
        ...p,
        investorName: inv?.name ?? null,
        ownerName: p.soldByUserId ? (await tx.select({ name: users.name }).from(users).where(eq(users.id, p.soldByUserId)).limit(1))[0]?.name ?? null : null,
      };
    });
    if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(policyForViewer(session, row));
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parse = Patch.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json(
        { error: "invalid body", issues: parse.error.issues },
        { status: 400 }
      );
    }
    const clientMeta = clientMetaFromHeaders(req.headers);
    const care = await policyCareOn(session);

    const result = await withTenant(session.tenantId, async (tx) => {
      // Same scope as GET (own book unless a manager, client in scope) — the
      // write skipped the ownership check the read and renew make.
      const before = await loadViewablePolicy(tx, session, id);
      if (!before) return null;

      if (parse.data.policyType) assertOwnType(session, parse.data.policyType);
      const { investorId, renewedFromId, ...sent } = parse.data;
      if (investorId && investorId !== before.investorId) {
        throw Object.assign(new Error("A saved policy stays with its client. Cancel it and add it under the right client."), { status: 400 });
      }
      const patch: any = { ...sent, updatedAt: new Date() };
      // Someone who is not shown the commission cannot change it either.
      if (!seesCommission(session)) delete patch.commissionPaisa;
      if (patch.documents) patch.documents = keepFiles(before.documents, patch.documents);
      if (!care || patch.soldByUserId === before.soldByUserId) delete patch.soldByUserId;
      if (patch.soldByUserId) await assertOwner(tx, session, patch.soldByUserId);
      const startOn = sent.riskCoverStartDate || sent.policyStartDate || before.riskCoverStartDate || before.policyStartDate || null;
      const renewed = care && renewedFromId && !before.renewedFromId ? await linkRenewed(tx, session, before, sent, startOn, renewedFromId) : null;
      if (renewed) Object.assign(patch, { renewedFromId: renewed.old.id, details: renewed.details });
      // In force again: whatever ended its renewal is over.
      if (care && before.renewalOutcome && before.status !== "active" && patch.status === "active") Object.assign(patch, { renewalOutcome: null, renewalReason: null });
      // Coerce numerics → strings for numeric() columns
      for (const k of [
        "sumAssured",
        "annualPremium",
        "surrenderValue",
        "commissionPaisa",
      ] as const) {
        if (patch[k] != null) patch[k] = String(patch[k]);
      }

      const r = await tx
        .update(insurancePolicies)
        .set(patch)
        .where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, session.tenantId)))
        .returning();

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "insurance.update",
        entityType: "insurance_policy",
        entityId: id,
        // The policy care firm's history shows what each field was.
        before: (care ? changedFrom(before, sent) : { status: before.status, planName: before.planName }) as any,
        after: { ...sent, ...(renewed ? { renewedFromId: renewed.old.id } : {}) } as any,
        ...clientMeta,
      });
      await policySaved(tx, { tenantId: session.tenantId, userId: session.userId }, id, before);
      if (renewed) await closeRenewed(tx, { tenantId: session.tenantId, userId: session.userId }, renewed.old, id, { renewalOn: r[0].nextPremiumDueDate ?? r[0].maturityDate, startOn });
      return r[0];
    });
    if (!result) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(policyForViewer(session, result));
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const clientMeta = clientMetaFromHeaders(req.headers);
    const found = await withTenant(session.tenantId, async (tx) => {
      // Same scope as GET / PATCH (404 when not visible).
      const before = await loadViewablePolicy(tx, session, id);
      if (!before) return false;
      await tx
        .update(insurancePolicies)
        .set({
          status: "cancelled",
          updatedAt: new Date(),
        } as any)
        .where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.tenantId, session.tenantId)));
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "insurance.delete",
        entityType: "insurance_policy",
        entityId: id,
        before: { planName: before.planName, status: before.status },
        ...clientMeta,
      });
      await policySaved(tx, { tenantId: session.tenantId, userId: session.userId }, id, before);
      return true;
    });
    if (!found) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
