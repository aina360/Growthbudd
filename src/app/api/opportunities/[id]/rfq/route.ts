/**
 * /api/opportunities/[id]/rfq — quotes from insurers on an insurance
 * opportunity (lib/insurance/rfq; flag "insuranceRfq").
 *
 *   GET   the request, the insurers' answers, known insurer emails and the
 *         client's documents that may be attached
 *   PUT   save what is asked and of whom
 *   POST  send | asked | reply | suggest | share | shared | carry
 */

import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { complianceDocuments } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { can } from "@/lib/auth/rbac";
import { requireSession, type SessionUser } from "@/lib/auth/session";
import { carryQuotes, insurerEmails, loadRfq, markAsked, markShared, quotableOpportunity, recordQuote, rfqEnabled, saveRfq, sendToInsurers, shareWithClient, suggestQuote } from "@/lib/insurance/rfq/service";
import { requireWorkOpportunities } from "@/lib/opportunities/access";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const uuid = z.string().uuid();
const money = z.coerce.number().nonnegative().max(1e13).nullish();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const line = (max: number) => z.string().trim().max(max);

const Save = z.object({
  policyType: line(40), nature: z.enum(["new", "renewal", "port"]), sumInsured: money,
  details: z.record(z.string().max(40), z.string().max(2000)).default({}),
  covers: z.array(line(80)).max(40).default([]), notes: line(4000).nullish(),
  replyBy: isoDay, quoteDueOn: isoDay, validTill: isoDay,
  insurers: z.array(z.object({ insurer: line(200), email: z.union([z.literal(""), z.string().trim().email().max(200)]).nullish() })).max(20),
});
const Act = z.discriminatedUnion("do", [
  z.object({ do: z.literal("send"), quoteIds: z.array(uuid).min(1).max(20), documentIds: z.array(uuid).max(10).default([]) }),
  z.object({ do: z.literal("asked"), quoteId: uuid }),
  z.object({ do: z.literal("suggest"), quoteId: uuid }),
  z.object({
    do: z.literal("reply"), quoteId: uuid, status: z.enum(["quoted", "declined", "awaited"]), plan: line(300).nullish(), sumInsured: money, netPremium: money, gst: money, premium: money,
    covers: z.array(line(80)).max(60).default([]), notes: line(2000).nullish(), declineReason: line(200).nullish(),
  }),
  z.object({ do: z.literal("share") }),
  z.object({ do: z.literal("shared") }),
  z.object({ do: z.literal("carry") }),
]);

const scope = (s: SessionUser) => ({ userId: s.userId, branchId: s.branchId ?? undefined, roles: s.roles });
const NOT_FOUND = () => NextResponse.json({ error: "Not found" }, { status: 404 });

async function open(params: Ctx["params"]): Promise<{ session: SessionUser; id: string } | null> {
  const session = await requireSession(), { id } = await params;
  return uuid.safeParse(id).success && (await rfqEnabled(session)) ? { session, id } : null;
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const at = await open(params);
    if (!at) return NOT_FOUND();
    const { session, id } = at;
    const out = await withTenant(session.tenantId, async (tx) => {
      const opp = await quotableOpportunity(tx, session, id, false);
      const documents = can(session.roles, "document.view", session.permissions)
        ? await tx.select({ id: complianceDocuments.id, name: complianceDocuments.name }).from(complianceDocuments).where(and(
          eq(complianceDocuments.tenantId, session.tenantId), eq(complianceDocuments.relatedEntityType, "investor"),
          eq(complianceDocuments.relatedEntityId, opp.investorId), isNull(complianceDocuments.supersededById))).orderBy(desc(complianceDocuments.createdAt)).limit(60)
        : [];
      return { rfq: await loadRfq(tx, session.tenantId, id), emails: await insurerEmails(tx, session.tenantId), documents };
    }, scope(session));
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  try {
    const at = await open(params);
    if (!at) return NOT_FOUND();
    requireWorkOpportunities(at.session);
    const parsed = Save.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      const email = parsed.error.issues.some((i) => i.path.includes("email"));
      return NextResponse.json({ error: email ? "Check the insurer's email." : "Invalid request" }, { status: 400 });
    }
    const rfq = await withTenant(at.session.tenantId, async (tx) => {
      await saveRfq(tx, at.session, await quotableOpportunity(tx, at.session, at.id), parsed.data);
      return loadRfq(tx, at.session.tenantId, at.id);
    }, scope(at.session));
    return NextResponse.json({ rfq });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const at = await open(params);
    if (!at) return NOT_FOUND();
    const { session, id } = at;
    requireWorkOpportunities(session);
    const parsed = Act.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const act = parsed.data;
    let extra: Record<string, unknown> = {};
    if (act.do === "send") extra = await sendToInsurers(session, id, act.quoteIds, act.documentIds);
    else if (act.do === "share") extra = await shareWithClient(session, id);
    const rfq = await withTenant(session.tenantId, async (tx) => {
      if (act.do !== "send" && act.do !== "share") {
        const opp = await quotableOpportunity(tx, session, id);
        if (act.do === "asked") await markAsked(tx, session, opp, act.quoteId);
        else if (act.do === "suggest") await suggestQuote(tx, session, opp, act.quoteId);
        else if (act.do === "shared") await markShared(tx, session, opp);
        else if (act.do === "reply") await recordQuote(tx, session, opp, act.quoteId, act);
        else {
          const step = await carryQuotes(tx, session, opp);
          if (!step.ok) throw Object.assign(new Error(step.error), { status: step.status });
        }
      }
      return loadRfq(tx, session.tenantId, id);
    }, scope(session));
    return NextResponse.json({ rfq, ...extra });
  } catch (err) {
    return handleApiError(err);
  }
}
