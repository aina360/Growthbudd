/**
 * What the CRM already knows about a proposal's recipient — so the builder
 * starts from it instead of a blank form.
 *
 * Every proposal used to begin with the RM retyping what the system had: the
 * risk profile, what the client already holds, how much they put in each
 * month. The suitability check only ran once products were entered, by which
 * point the RM had already built the wrong proposal.
 *
 * Nothing here is new arithmetic. It composes the helpers the rest of the CRM
 * already trusts:
 *   loadClientSummary        AUM, SIP book, risk status, family, RM
 *   assetClassExposure       how much of the book is equity
 *   assessSuitability        the risk profile's equity band (floor–ceiling)
 * so the builder can never disagree with the client page.
 *
 * A lead has no holdings and — in this data model — no risk profile (profiles
 * belong to investors). That is reported as such, never as zeros.
 */

import { loadExposureBook, type ExposureFolio } from "@/lib/investors/exposure-book";
import { valueInvestor } from "@/lib/finance/valuation";
import { capClass } from "./settings-core";
import { isMinorClient } from "@/lib/investors/type-rules";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { folios, goals, investors, leads, families } from "@/db/schema";
import { loadClientSummary } from "@/lib/investors/summary";
import { assetClassExposure } from "@/lib/investors/asset-class";
import { assessSuitability } from "@/lib/investors/suitability";
import { clientBand } from "@/lib/risk-profile/rule-profile";
import { loadActiveTemplate } from "@/lib/risk-profile/template";

type Tx = any;

export type ProposalSnapshot = {
  kind: "investor" | "lead";
  /** The record the numbers are about (for a family: the member or the head). */
  subjectId: string;
  name: string;
  family: string | null;
  rm: string | null;
  /** Can the proposal actually reach them? */
  hasEmail: boolean;
  hasPhone: boolean;
  /**
   * A minor needs no risk profile to be sent a proposal (the firm's rule of
   * 2026-10-30). Only ever true for a minor client.
   */
  riskExempt: boolean;
  risk: {
    /** conservative / moderate / aggressive / very_aggressive, or null. */
    category: string | null;
    /**
     * The suitability rule the client's band follows on the FIRM'S own risk bands
     * (lib/risk-profile/rule-profile.ts) — what every scheme-risk check compares
     * against. Equals `category` for a firm on the standard bands.
     */
    ruleProfile: string | null;
    /** The firm's name for the client's band ("Moderately conservative"), when known. */
    bandLabel: string | null;
    score: number | null;
    signedAt: string | null;
    /** Completed / Provisional / Due for review / Not completed. */
    status: string;
  };
  /** Null for a lead — no holdings is not ₹0 of holdings. */
  holdings: null | {
    aum: number;
    sipBook: number;
    /** Equity share of what is classifiable, or null when too little is. */
    equityPct: number | null;
    /** Rupee value of the equity part, for the "equity after" estimate. */
    equityValue: number;
    /** Each scheme held, largest first — for switch / redeem lines and the
     *  "already holds" / same-category checks. */
    schemes: HeldScheme[];
    /** SIPs running today, largest a month first — what "Stop SIP" picks from. */
    sips: HeldSip[];
    /** ₹ by asset class (equity / hybrid / debt / gold / other) — the
     *  "before" of the before/after allocation. */
    allocation: Record<string, number>;
  };
  /** The risk profile's equity band, when there is a profile. */
  band: { floor: number; ceiling: number } | null;
  goals: Array<SnapshotGoal>;
  /** Lead stage, for a lead. */
  stage: string | null;
};

export type HeldScheme = {
  schemeCode: string | null;
  schemeName: string;
  folioNumber: string | null;
  category: string | null;
  value: number;
  /** The fund house, when the registrar gave it — a switch stays inside it. */
  amcName?: string | null;
};

export type HeldSip = {
  id: string;
  schemeCode: string | null;
  schemeName: string;
  folioNumber: string | null;
  amcName: string | null;
  amount: number;
  frequency: string;
  /** Day of the month it is debited. */
  day: string | null;
};

/** A goal with what the goal maths needs (lib/goal-planning/stored, pure). */
export type SnapshotGoal = {
  id?: string;
  name: string;
  targetYear: number | null;
  targetAmount?: number | null;
  targetDate?: string | null;
  currentValue?: number | null;
  existingMonthlySip?: number | null;
  expectedReturn?: number | null;
  inflationPct?: number | null;
  stepUpPct?: number | null;
  glidePath?: string | null;
};

export async function loadProposalSnapshot(
  tx: Tx,
  tenantId: string,
  who: { investorId?: string | null; familyId?: string | null; leadId?: string | null }
): Promise<ProposalSnapshot | null> {
  // A family proposal is about the chosen member, else the family head.
  let investorId = who.investorId ?? null;
  if (!investorId && who.familyId) {
    const [f] = await tx
      .select({ primary: families.primaryInvestorId })
      .from(families)
      .where(and(eq(families.id, who.familyId), eq(families.tenantId, tenantId)))
      .limit(1);
    investorId = f?.primary ?? null;
  }

  if (investorId) return investorSnapshot(tx, tenantId, investorId);
  if (who.leadId) return leadSnapshot(tx, tenantId, who.leadId);
  return null;
}

async function investorSnapshot(tx: Tx, tenantId: string, investorId: string): Promise<ProposalSnapshot | null> {
  const [inv] = await tx
    .select({
      id: investors.id,
      name: investors.name,
      email: investors.email,
      phone: investors.phone,
      riskProfile: investors.riskProfile,
      riskScore: investors.riskProfileScore,
      riskSignedAt: investors.riskProfileSignedAt,
      investorCategory: investors.investorCategory,
      isMinor: investors.isMinor,
    })
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.tenantId, tenantId), isNull(investors.deletedAt)))
    .limit(1);
  if (!inv) return null;

  const summary = await loadClientSummary(tx, tenantId, investorId);
  // Holdings stored without a category take it from the AMFI master, so the
  // equity share here matches the client page and the suitability email.
  let valuation: Awaited<ReturnType<typeof valueInvestor>> | null = null;
  try {
    valuation = await valueInvestor(tx, investorId);
  } catch (err) {
    console.warn("[proposal-snapshot] valuation unavailable:", (err as Error)?.message);
  }
  const folioRows = await loadExposureBook(tx, tenantId, investorId, valuation);
  const exposure = assetClassExposure(folioRows as any);
  const suit = assessSuitability(inv.riskProfile ?? null, exposure.equityPct, exposure.classifiedPct);
  const ladder = clientBand((await loadActiveTemplate(tx, tenantId)).bands, {
    category: inv.riskProfile ?? null,
    score: inv.riskScore != null ? Number(inv.riskScore) : null,
  });

  const goalRows = await tx
    .select({
      id: goals.id, name: goals.name, targetDate: goals.targetDate, targetAmount: goals.targetAmount,
      currentValue: goals.currentValue, existingMonthlySip: goals.existingMonthlySip,
      monthlyContribution: goals.monthlyContribution, expectedReturn: goals.expectedReturn,
      inflationPct: goals.inflationPct, stepUpPct: goals.stepUpPct, glidePath: goals.glidePath, status: goals.status,
    })
    .from(goals)
    .where(and(eq(goals.tenantId, tenantId), eq(goals.investorId, investorId)))
    .orderBy(asc(goals.targetDate))
    .limit(12);

  const aum = summary?.aum ?? 0;
  return {
    kind: "investor",
    subjectId: investorId,
    name: inv.name,
    family: summary?.family ?? null,
    rm: summary?.rm ?? null,
    hasEmail: !!inv.email,
    hasPhone: !!inv.phone,
    riskExempt: isMinorClient(inv),
    risk: {
      category: inv.riskProfile ?? null,
      ruleProfile: ladder.rule,
      bandLabel: ladder.band?.label ?? null,
      score: inv.riskScore != null ? Number(inv.riskScore) : null,
      signedAt: inv.riskSignedAt ? new Date(inv.riskSignedAt).toISOString() : null,
      status: summary?.risk ?? "Not completed",
    },
    holdings: {
      aum,
      sipBook: summary?.sipBook ?? 0,
      equityPct: exposure.equityPct,
      equityValue: exposure.equityPct != null ? (aum * exposure.equityPct) / 100 : 0,
      ...heldSchemes(folioRows, valuation),
      sips: await runningSips(tx, tenantId, investorId),
    },
    band: suit.band ? { floor: suit.band.floor, ceiling: suit.band.ceiling } : null,
    goals: goalRows
      .filter((g: any) => g.status !== "abandoned" && g.status !== "achieved")
      .map((g: any) => ({
        id: g.id,
        name: g.name,
        targetYear: g.targetDate ? new Date(g.targetDate).getFullYear() : null,
        targetAmount: n(g.targetAmount),
        targetDate: g.targetDate ? String(g.targetDate).slice(0, 10) : null,
        currentValue: n(g.currentValue),
        existingMonthlySip: n(g.existingMonthlySip) ?? n(g.monthlyContribution),
        expectedReturn: n(g.expectedReturn),
        inflationPct: n(g.inflationPct),
        stepUpPct: n(g.stepUpPct),
        glidePath: g.glidePath ?? null,
      })),
    stage: null,
  };
}

async function leadSnapshot(tx: Tx, tenantId: string, leadId: string): Promise<ProposalSnapshot | null> {
  const [l] = await tx
    .select({ id: leads.id, name: leads.name, email: leads.email, phone: leads.phone, stage: leads.stage, converted: leads.convertedInvestorId })
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId)))
    .limit(1);
  if (!l) return null;
  // A converted lead IS a client now — describe the client.
  if (l.converted) return investorSnapshot(tx, tenantId, l.converted);

  const owner = (
    await tx.execute(sql`
      SELECT u.name FROM leads l LEFT JOIN users u ON u.id = l.owner_id
       WHERE l.id = ${leadId}::uuid LIMIT 1
    `)
  ).rows[0] as { name?: string } | undefined;

  // A lead's questionnaire is filed against the lead id (the public risk-profile
  // form; carried to the client on conversion). Signed in the last year is
  // confirmed — the same 12-month rule as a client's (lib/investors/summary).
  const rp = (
    await tx.execute(sql`
      SELECT final_category, total_score, signed_at FROM risk_profile_responses
       WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${leadId}::uuid
       ORDER BY COALESCE(signed_at, created_at) DESC LIMIT 1
    `)
  ).rows[0] as { final_category?: string; total_score?: number; signed_at?: string | null } | undefined;
  const signedAt = rp?.signed_at ? new Date(rp.signed_at).toISOString() : null;
  const leadBand = rp?.final_category
    ? clientBand((await loadActiveTemplate(tx, tenantId)).bands, {
        category: rp.final_category,
        score: rp.total_score != null ? Number(rp.total_score) : null,
      })
    : null;
  const risk: ProposalSnapshot["risk"] = rp?.final_category
    ? {
        category: rp.final_category,
        ruleProfile: leadBand?.rule ?? null,
        bandLabel: leadBand?.band?.label ?? null,
        score: rp.total_score != null ? Number(rp.total_score) : null,
        signedAt,
        status: !signedAt ? "Not completed" : Date.parse(signedAt) < Date.now() - 365 * 864e5 ? "Due for review" : "Completed",
      }
    : { category: null, ruleProfile: null, bandLabel: null, score: null, signedAt: null, status: "Not completed" };

  return {
    kind: "lead",
    subjectId: leadId,
    name: l.name,
    family: null,
    rm: owner?.name ?? null,
    hasEmail: !!l.email,
    hasPhone: !!l.phone,
    riskExempt: false,
    risk,
    holdings: null,
    band: null,
    goals: [],
    stage: l.stage ?? null,
  };
}

const n = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/** Running SIPs — the SIP book's "active", with those still awaiting registration. */
async function runningSips(tx: Tx, tenantId: string, investorId: string): Promise<HeldSip[]> {
  const rows = (
    await tx.execute(sql`
      SELECT id, scheme_code, scheme_name, folio_number, amc_name, amount, frequency, sip_date
        FROM sips
       WHERE tenant_id = ${tenantId}::uuid AND investor_id = ${investorId}::uuid AND status IN ('active', 'pending')
       ORDER BY amount DESC LIMIT 100
    `)
  ).rows as any[];
  return rows
    .filter((r) => Number(r.amount) > 0)
    .map((r) => ({
      id: r.id,
      schemeCode: r.scheme_code ?? null,
      schemeName: String(r.scheme_name ?? "").trim() || "SIP",
      folioNumber: r.folio_number ?? null,
      amcName: r.amc_name ?? null,
      amount: Number(r.amount),
      frequency: r.frequency ?? "monthly",
      day: r.sip_date ?? null,
    }));
}

/** The schemes held (largest first) and ₹ by asset class. */
function heldSchemes(
  folioRows: ExposureFolio[],
  valuation: { holdings?: Array<{ schemeCode: string | null; folioNumber: string | null; amcName?: string | null }> } | null
): { schemes: HeldScheme[]; allocation: Record<string, number> } {
  const folioOf = new Map<string, string | null>();
  for (const h of valuation?.holdings ?? []) if (h.schemeCode) folioOf.set(String(h.schemeCode), h.folioNumber ?? null);
  const amcOf = new Map<string, string | null>();
  for (const h of valuation?.holdings ?? []) if (h.schemeCode && h.amcName) amcOf.set(String(h.schemeCode), h.amcName);
  const schemes: HeldScheme[] = [];
  const allocation: Record<string, number> = {};
  for (const f of folioRows) {
    for (const leg of f.schemes ?? []) {
      const value = Number(leg.value ?? 0);
      if (!(value > 0)) continue;
      const code = leg.schemeCode ? String(leg.schemeCode) : null;
      schemes.push({
        schemeCode: code,
        schemeName: String(leg.schemeName ?? "Scheme"),
        folioNumber: code ? folioOf.get(code) ?? null : null,
        category: leg.category ?? null,
        value: Math.round(value),
        amcName: code ? amcOf.get(code) ?? null : null,
      });
      const cls = capClass(leg.category, leg.schemeName);
      allocation[cls] = (allocation[cls] ?? 0) + value;
    }
  }
  schemes.sort((a, b) => b.value - a.value);
  return { schemes, allocation };
}
