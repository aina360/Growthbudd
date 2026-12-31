import { handleApiError } from "@/lib/api/error-handler";
/**
 * Proposals collection.
 *   GET  /api/proposals
 *   POST /api/proposals
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap, can } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { proposals, investors, families } from "@/db/schema";
import { withSchemePerformance } from "@/lib/mf/scheme-performance";
import { prepareProducts } from "@/lib/proposals/prepare";
import { proposalTotals } from "@/lib/proposals/projections";
import { proposalScopeSql } from "@/lib/proposals/access";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadViewableLead } from "@/lib/leads/access";
import { loadViewableFamily } from "@/lib/families/access";
import { nextProposalNumber } from "@/lib/proposals/number";

export const dynamic = "force-dynamic";

/**
 * Discriminated union for product line items.
 * Mirrors the ProposalLineItem TS union in src/db/schema/proposals.ts.
 */
// z.object STRIPS keys it doesn't list, so every field the builder sends has
// to be here — otherwise a SIP's step-up or an SWP's withdrawal is silently
// dropped on save and the client is shown a different proposal.
/** Family proposals: whose line it is (checked against the family on save). */
const LINE_MEMBER = { memberId: z.string().uuid().optional(), memberName: z.string().max(200).optional() };

const LineMF = z.object({
  kind: z.literal("mf"),
  ...LINE_MEMBER,
  schemeName: z.string().min(1).max(200),
  amcName: z.string().max(120).optional(),
  schemeCode: z.string().max(40).optional(),
  category: z.string().max(60).optional(),
  recommendationType: z.enum(["sip", "lumpsum", "swp", "stp", "switch", "redeem", "redeem_repurchase", "sip_stop", "sip_change"]).optional(),
  planType: z.enum(["regular", "direct"]).optional(),
  monthlyAmount: z.number().min(0).optional(),
  lumpsum: z.number().min(0).optional(),
  sipTermYears: z.number().min(0).max(50).optional(),
  stepUpPct: z.number().min(0).max(100).optional(),
  expectedReturn: z.number().min(0).max(60).optional(),
  // The AMFI riskometer's six levels.
  riskRating: z.enum(["low", "low_to_moderate", "moderate", "moderately_high", "high", "very_high"]).optional(),
  projectedCorpus: z.number().min(0).optional(),
  goal: z.string().max(120).optional(),
  corpusRequired: z.number().min(0).optional(),
  monthlyWithdrawal: z.number().min(0).optional(),
  swpPeriodMonths: z.number().int().min(0).max(600).optional(),
  toSchemeName: z.string().max(200).optional(),
  toSchemeCode: z.string().max(40).optional(),
  monthlyTransfer: z.number().min(0).optional(),
  numInstallments: z.number().int().min(0).max(600).optional(),
  suitabilityReason: z.string().max(1000).optional(),
  notes: z.string().max(500).optional(),
  goalId: z.string().uuid().optional(),
  toCategory: z.string().max(60).optional(),
  folioNumber: z.string().max(60).optional(),
  amount: z.number().min(0).optional(),
  allUnits: z.boolean().optional(),
  toAmcName: z.string().max(120).optional(),
  sipId: z.string().uuid().optional(),
  sipAmount: z.number().min(0).optional(),
  sipFrequency: z.string().max(20).optional(),
  // The task form and the platforms take 1 to 28; a SIP running on the 29th-31st may still say so.
  sipDay: z.number().int().min(1).max(28).optional(),
  sipDayNow: z.number().int().min(1).max(31).optional(),
  newSipAmount: z.number().min(0).optional(),
  verdictReason: z.string().max(1000).optional(),
  // A new fund offer: only the id counts — the server refreshes the rest.
  nfo: z.object({ amfiId: z.string().max(20) }).passthrough().nullable().optional(),
  // Server-filled fields (performance, firmVerdict, schemeFacts, taxEstimate)
  // are deliberately absent: z.object drops them, and the server adds its own.
});

const LineInsurance = z.object({
  kind: z.literal("insurance"),
  ...LINE_MEMBER,
  policyName: z.string().min(1).max(200),
  insurer: z.string().max(120).optional(),
  policyType: z.enum(["term", "ulip", "endowment", "health", "money_back", "other"]).optional(),
  sumAssured: z.number().min(0).optional(),
  annualPremium: z.number().min(0).optional(),
  termYears: z.number().min(0).max(99).optional(),
  riderNotes: z.string().max(300).optional(),
  notes: z.string().max(500).optional(),
});

const LinePMS = z.object({
  kind: z.literal("pms"),
  ...LINE_MEMBER,
  strategyName: z.string().min(1).max(200),
  manager: z.string().max(120).optional(),
  minInvestment: z.number().min(0).optional(),
  proposedAmount: z.number().min(0).optional(),
  expectedReturn: z.number().min(0).max(60).optional(),
  termYears: z.number().min(0).max(50).optional(),
  exitLoad: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});

const LineAIF = z.object({
  kind: z.literal("aif"),
  ...LINE_MEMBER,
  fundName: z.string().min(1).max(200),
  manager: z.string().max(120).optional(),
  category: z.enum(["cat1", "cat2", "cat3"]).optional(),
  minInvestment: z.number().min(0).optional(),
  proposedAmount: z.number().min(0).optional(),
  lockInYears: z.number().min(0).max(20).optional(),
  targetIrr: z.number().min(0).max(60).optional(),
  notes: z.string().max(500).optional(),
});

const LineOther = z.object({
  kind: z.literal("other"),
  ...LINE_MEMBER,
  productName: z.string().min(1).max(200),
  company: z.string().max(120).optional(),
  amount: z.number().min(0).optional(),
  expectedReturn: z.number().min(0).max(60).optional(),
  termYears: z.number().min(0).max(99).optional(),
  remarks: z.string().max(300).optional(),
  notes: z.string().max(500).optional(),
});

const LineItem = z.discriminatedUnion("kind", [LineMF, LineInsurance, LinePMS, LineAIF, LineOther]);

/**
 * Strip null / "" / non-finite-number values from a product item so OPTIONAL
 * fields fall back to `undefined` (which the schema accepts) instead of failing.
 * Two real-world sources of these: JSON.stringify turns NaN→null (e.g. a number
 * input that received a comma-formatted "2,29,80,000" → Number(...) === NaN),
 * and empty <select>s emit "" for optional enums. Required string fields
 * (schemeName/policyName/…) are not "", so they still validate as before.
 */
function cleanProductItem(it: unknown): unknown {
  if (!it || typeof it !== "object") return it;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(it as Record<string, unknown>)) {
    if (v === null || v === "") continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  return out;
}
const ProductsField = z
  .preprocess((a) => (Array.isArray(a) ? a.map(cleanProductItem) : a), z.array(LineItem))
  .default([]);

const CreateBody = z
  .object({
    recipientType: z.enum(["investor", "lead", "family"]),
    investorId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    familyId: z.string().uuid().optional(),
    /** The client opportunity this proposal answers (lib/opportunities). */
    opportunityId: z.string().uuid().optional(),
    /** Allow caller to override; otherwise we snapshot from the resolved record. */
    recipientName: z.string().max(200).optional(),
    recipientEmail: z.string().email().optional().or(z.literal("")),
    recipientPhone: z.string().max(40).optional(),

    type: z
      .enum(["comprehensive", "mutual_fund", "insurance", "pms", "aif", "mixed"])
      .default("mutual_fund"),

    title: z.string().min(2).max(200),
    summary: z.string().max(1000).optional(),
    coverLetter: z.string().max(4000).optional(),
    disclaimer: z.string().max(2000).optional(),

    products: ProductsField,
    riskRating: z
      .enum(["conservative", "moderate", "aggressive", "mixed"])
      .optional(),
    validUntil: z.string().optional(),
    attachments: z.array(z.object({ name: z.string(), url: z.string() })).optional(),
    suitabilityNote: z.string().max(2000).optional(),
    suitabilityOverrideReason: z.string().max(2000).optional(),
  })
  .refine(
    (b) =>
      (b.recipientType === "investor" && !!b.investorId) ||
      (b.recipientType === "lead" && !!b.leadId) ||
      (b.recipientType === "family" && !!b.familyId),
    {
      message:
        "investorId required for investor recipient; leadId required for lead recipient; familyId required for family recipient",
      path: ["recipientType"],
    }
  );

export async function GET() {
  try {
    const session = await requireSession();
    requireCap(session.roles, "proposal.view", session.permissions);
    const seesAll = can(session.roles, "investor.view.all", session.permissions) || can(session.roles, "compliance.view", session.permissions);

    const rows = await withTenant(session.tenantId, async (tx) => {
      // Own-proposals rule + the recipient's (client / lead / family) scope.
      const scope = await proposalScopeSql(tx, session);
      if (seesAll) {
        return tx.select().from(proposals).where(scope).orderBy(desc(proposals.createdAt));
      } else {
        return tx.select().from(proposals).where(and(eq(proposals.preparedByUserId, session.userId), scope)).orderBy(desc(proposals.createdAt));
      }
    });
    return NextResponse.json({ proposals: rows });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "proposal.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const parse = CreateBody.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) {
      return NextResponse.json(
        { error: "invalid body", issues: parse.error.issues },
        { status: 400 }
      );
    }
    const body = parse.data;
    // Each scheme's past returns, from its NAV history — fetched here, before
    // the transaction, because it goes to the network.
    body.products = await withSchemePerformance(body.products);
    const id = uuid();
    let proposalNumber: string | null = null;
    const clientMeta = clientMetaFromHeaders(req.headers);

    await withTenant(session.tenantId, async (tx) => {
      // Resolve recipient snapshot from the linked record if not provided.
      let name = body.recipientName;
      let email = body.recipientEmail || null;
      let phone = body.recipientPhone || null;
      // For family recipients we also derive an investorId pointer (the family
      // head / primary investor) so the proposal stays linked to a real client
      // for downstream queries (conversion, dashboards).
      let resolvedInvestorId = body.investorId ?? null;

      if (body.recipientType === "investor" && body.investorId) {
        // The client must be in the caller's book.
        const inv = await loadViewableInvestor(tx, session, body.investorId);
        if (!inv) throw Object.assign(new Error("client not found"), { status: 404 });
        if (inv) {
          name = name || inv.name;
          email = email || (inv as any).email || null;
          phone = phone || (inv as any).phone || (inv as any).mobile || null;
        }
      } else if (body.recipientType === "lead" && body.leadId) {
        // The lead must be one the caller may see.
        const ld = await loadViewableLead(tx, session, body.leadId);
        if (!ld) throw Object.assign(new Error("lead not found"), { status: 404 });
        if (ld) {
          name = name || ld.name;
          email = email || (ld as any).email || null;
          phone = phone || (ld as any).phone || null;
        }
      } else if (body.recipientType === "family" && body.familyId) {
        // The family must be one the caller may see.
        if (!(await loadViewableFamily(tx, session, body.familyId))) {
          throw Object.assign(new Error("family not found"), { status: 404 });
        }
        const fam = (
          await tx.select().from(families).where(eq(families.id, body.familyId)).limit(1)
        )[0];
        if (fam) {
          const headName = ((fam as any).headName as string | null) ?? "";
          // Only suffix " Family" when the head name doesn't already end with it.
          const headEndsWithFamily = /\bfamily\b\s*$/i.test(headName);
          const displayFamilyName =
            (fam as any).familyName ||
            (headName
              ? headEndsWithFamily
                ? headName
                : `${headName} Family`
              : null);
          // Resolve the family head / primary investor for contact details.
          if ((fam as any).primaryInvestorId) {
            resolvedInvestorId = (fam as any).primaryInvestorId;
            const head = (
              await tx
                .select()
                .from(investors)
                .where(eq(investors.id, (fam as any).primaryInvestorId))
                .limit(1)
            )[0];
            if (head) {
              email = email || (head as any).email || null;
              phone = phone || (head as any).phone || (head as any).mobile || null;
              // Default the name to "Mehta Family (Anil Mehta)" so the PDF is unambiguous.
              if (!name) {
                name = displayFamilyName
                  ? `${displayFamilyName} (${head.name})`
                  : head.name;
              }
            }
          }
          if (!name && displayFamilyName) name = displayFamilyName;
        }
      }
      if (!name) {
        throw Object.assign(new Error("recipient name unresolved"), { status: 400 });
      }

      // The firm's verdict / scheme facts / tax estimates, then its rules.
      const prepared = await prepareProducts(tx, session.tenantId, body.products, {
        investorId: resolvedInvestorId,
        familyId: body.recipientType === "family" ? body.familyId ?? null : null,
        canRead: async (id) => id === resolvedInvestorId || !!(await loadViewableInvestor(tx, session, id)),
      });
      if (prepared.errors.length) {
        throw Object.assign(new Error(prepared.errors.join(" ")), { status: 400, issues: prepared.errors });
      }
      body.products = prepared.products as typeof body.products;

      proposalNumber = await nextProposalNumber(tx);
      const totals = proposalTotals(body.products);

      // Only an opportunity of THIS client may be linked — for a family
      // proposal, of any member of the family (resolvedInvestorId is only the
      // head). Anything else is dropped.
      let opportunityId: string | null = null;
      if (body.opportunityId && (resolvedInvestorId || (body.recipientType === "family" && body.familyId))) {
        const whose = body.recipientType === "family" && body.familyId
          ? sql`o.investor_id IN (SELECT id FROM investors WHERE tenant_id = ${session.tenantId}::uuid AND family_id = ${body.familyId}::uuid)`
          : sql`o.investor_id = ${resolvedInvestorId}::uuid`;
        const r = await tx.execute(sql`
          SELECT o.id FROM client_opportunities o
           WHERE o.id = ${body.opportunityId}::uuid AND o.tenant_id = ${session.tenantId}::uuid AND ${whose}
        `);
        opportunityId = (r.rows[0] as { id: string } | undefined)?.id ?? null;
      }

      await tx.insert(proposals).values({
        id,
        tenantId: session.tenantId,
        branchId: session.branchId ?? null,
        opportunityId,
        proposalNumber,
        recipientType: body.recipientType,
        investorId: resolvedInvestorId,
        leadId: body.leadId ?? null,
        familyId: body.familyId ?? null,
        recipientName: name,
        recipientEmail: email,
        recipientPhone: phone,
        type: body.type,
        title: body.title,
        summary: body.summary ?? null,
        coverLetter: body.coverLetter ?? null,
        disclaimer: body.disclaimer ?? null,
        products: body.products,
        totalInvestment: totals.totalInvestment != null ? String(totals.totalInvestment) : null,
        expectedCorpus: totals.expectedCorpus != null ? String(totals.expectedCorpus) : null,
        riskRating: body.riskRating ?? null,
        status: "draft",
        validUntil: body.validUntil ? new Date(body.validUntil) : null,
        preparedByUserId: session.userId,
        preparedAt: new Date(),
        attachments: body.attachments ?? [],
        suitabilityNote: body.suitabilityNote ?? null,
        suitabilityOverrideReason: body.suitabilityOverrideReason ?? null,
      } as any);

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "proposal.create",
        entityType: "proposal",
        entityId: id,
        after: { proposalNumber, title: body.title, type: body.type, status: "draft" },
        ...clientMeta,
      });

      // A draft deliberately does NOT move the journey. It used to mark the
      // lead Won the moment an RM opened a blank proposal, before the client
      // had seen anything. The journey moves when the proposal is SENT (to
      // Proposal Sent) and when the client ACCEPTS it (to Won).
    });

    return NextResponse.json({ id, proposalNumber }, { status: 201 });
  } catch (err: any) {
    return handleApiError(err);
  }
}
