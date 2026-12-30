import { handleApiError } from "@/lib/api/error-handler";
/**
 * The saved, unsigned risk questionnaire of one client.
 *
 *   GET    /api/risk-profiles/draft?investorId=                                  the saved draft, or null (the mobile app)
 *   PUT    /api/risk-profiles/draft  { investorId, answers, age?, rmRemarks? }   save or replace
 *   DELETE /api/risk-profiles/draft?investorId=                                  discard
 *
 * A draft is not a risk profile: nothing on the client changes until the profile
 * is submitted with the client's sign-off (POST /api/risk-profiles).
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { riskProfileDrafts } from "@/db/schema";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadRiskDraft } from "@/lib/risk-profile/drafts";

export const dynamic = "force-dynamic";

const Body = z.object({
  investorId: z.string().uuid(),
  answers: z.record(z.string().max(100), z.string().max(200)),
  age: z.coerce.number().int().min(1).max(120).nullish(),
  rmRemarks: z.string().max(4000).nullish(),
});

const notFound = () => Object.assign(new Error("Client not found."), { status: 404 });

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "risk_profile.manage", session.permissions);
    const investorId = z.string().uuid().safeParse(req.nextUrl.searchParams.get("investorId"));
    if (!investorId.success) return NextResponse.json({ error: "investorId is required" }, { status: 400 });

    const draft = await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, investorId.data))) throw notFound();
      return loadRiskDraft(tx, session.tenantId, investorId.data);
    });

    return NextResponse.json({ draft });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "risk_profile.manage", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "invalid body", issues: parsed.error.issues }, { status: 400 });
    const body = parsed.data;

    await withTenant(session.tenantId, async (tx) => {
      // Data scope: only a client in the viewer's book.
      if (!(await loadViewableInvestor(tx, session, body.investorId))) throw notFound();
      const values = {
        answers: body.answers,
        age: body.age ?? null,
        rmRemarks: body.rmRemarks?.trim() || null,
        savedById: session.userId,
        updatedAt: new Date(),
      };
      await tx
        .insert(riskProfileDrafts)
        .values({ tenantId: session.tenantId, investorId: body.investorId, ...values })
        .onConflictDoUpdate({ target: [riskProfileDrafts.tenantId, riskProfileDrafts.investorId], set: values });
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "risk_profile.draft_saved",
        entityType: "investor",
        entityId: body.investorId,
        ...clientMetaFromHeaders(req.headers),
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "risk_profile.manage", session.permissions);
    const investorId = z.string().uuid().safeParse(req.nextUrl.searchParams.get("investorId"));
    if (!investorId.success) return NextResponse.json({ error: "investorId is required" }, { status: 400 });

    await withTenant(session.tenantId, async (tx) => {
      if (!(await loadViewableInvestor(tx, session, investorId.data))) throw notFound();
      const gone = await tx
        .delete(riskProfileDrafts)
        .where(and(eq(riskProfileDrafts.tenantId, session.tenantId), eq(riskProfileDrafts.investorId, investorId.data)))
        .returning({ id: riskProfileDrafts.id });
      if (!gone.length) return;
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "risk_profile.draft_discarded",
        entityType: "investor",
        entityId: investorId.data,
        ...clientMetaFromHeaders(req.headers),
      });
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
