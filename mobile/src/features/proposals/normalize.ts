/**
 * Proposals as the screens can draw them, whatever production sends — lines
 * saved by an older builder with no `kind`, a null in the products array,
 * money as text, a snapshot with no risk block. Made safe here, once, so the
 * page, the board and the builder never dereference what isn't there.
 * A null stays null: no investment is "—", never ₹0.
 */

import type { Proposal, ProposalLine, ProposalSnapshot } from "./api";

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const numOrNull = (v: unknown): number | null => {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const KINDS = new Set(["mf", "insurance", "pms", "aif", "other"]);

/**
 * One line of proposals.products. A line with no kind (an older builder) is
 * read by the name it carries; one that carries nothing usable is dropped.
 */
export function normalizeLine(raw: unknown): ProposalLine | null {
  if (!isObj(raw)) return null;
  const kind = KINDS.has(raw.kind) ? raw.kind
    : raw.schemeName != null ? "mf"
    : raw.policyName != null ? "insurance"
    : raw.strategyName != null ? "pms"
    : raw.fundName != null ? "aif"
    : "other";
  const name = (k: string) => str(raw[k]) ?? str(raw.name) ?? str(raw.productName) ?? "Recommendation";
  switch (kind) {
    case "mf": return { ...raw, kind, schemeName: name("schemeName") } as ProposalLine;
    case "insurance": return { ...raw, kind, policyName: name("policyName") } as ProposalLine;
    case "pms": return { ...raw, kind, strategyName: name("strategyName") } as ProposalLine;
    case "aif": return { ...raw, kind, fundName: name("fundName") } as ProposalLine;
    default: return { ...raw, kind: "other", productName: name("productName") } as ProposalLine;
  }
}

/** One proposal row (the list, the page). Null when it has no id. */
export function normalizeProposal(raw: unknown): Proposal | null {
  if (!isObj(raw) || !str(raw.id)) return null;
  const products = (Array.isArray(raw.products) ? raw.products : []).map(normalizeLine).filter((l): l is ProposalLine => !!l);
  const accepted = Array.isArray(raw.acceptedItems)
    ? raw.acceptedItems.map((n: unknown) => numOrNull(n)).filter((n: number | null): n is number => n != null && Number.isInteger(n) && n >= 0)
    : null;
  const version = numOrNull(raw.version);
  const recipientType = raw.recipientType === "lead" || raw.recipientType === "family" ? raw.recipientType : "investor";
  return {
    ...raw,
    id: raw.id,
    proposalNumber: str(raw.proposalNumber) ?? "Proposal",
    recipientType,
    recipientName: str(raw.recipientName) ?? "—",
    recipientEmail: str(raw.recipientEmail),
    recipientPhone: str(raw.recipientPhone),
    type: str(raw.type) ?? "mixed",
    title: str(raw.title) ?? "Proposal",
    status: str(raw.status) ?? "draft",
    products,
    acceptedItems: accepted,
    version: version != null && version >= 1 ? Math.round(version) : null,
    viewCount: numOrNull(raw.viewCount),
    totalInvestment: numOrNull(raw.totalInvestment),
    expectedCorpus: numOrNull(raw.expectedCorpus),
    executedAmount: numOrNull(raw.executedAmount),
    riskRating: str(raw.riskRating),
    summary: str(raw.summary),
    coverLetter: str(raw.coverLetter),
    disclaimer: str(raw.disclaimer),
    suitabilityNote: typeof raw.suitabilityNote === "string" ? raw.suitabilityNote : null,
    suitabilityOverrideReason: typeof raw.suitabilityOverrideReason === "string" ? raw.suitabilityOverrideReason : null,
    rejectionReason: str(raw.rejectionReason),
    changeRequestNote: str(raw.changeRequestNote),
    createdAt: str(raw.createdAt) ?? "",
  } as Proposal;
}

export const normalizeProposals = (raw: unknown): Proposal[] =>
  (Array.isArray(raw) ? raw : []).map(normalizeProposal).filter((p): p is Proposal => !!p);

/** GET /api/proposals/snapshot — the risk block, holdings and goals always in shape. */
export function normalizeSnapshot(raw: unknown): ProposalSnapshot | null {
  if (!isObj(raw) || !str(raw.subjectId)) return null;
  const risk = isObj(raw.risk) ? raw.risk : {};
  const h = isObj(raw.holdings) ? raw.holdings : null;
  const band = isObj(raw.band) && numOrNull(raw.band.floor) != null && numOrNull(raw.band.ceiling) != null
    ? { floor: numOrNull(raw.band.floor)!, ceiling: numOrNull(raw.band.ceiling)! } : null;
  return {
    ...raw,
    kind: raw.kind === "lead" ? "lead" : "investor",
    subjectId: raw.subjectId,
    name: str(raw.name) ?? "—",
    family: str(raw.family),
    rm: str(raw.rm),
    hasEmail: !!raw.hasEmail,
    hasPhone: !!raw.hasPhone,
    riskExempt: !!raw.riskExempt,
    risk: {
      category: str(risk.category),
      score: numOrNull(risk.score),
      signedAt: str(risk.signedAt),
      status: str(risk.status) ?? "Not completed",
    },
    holdings: h ? { aum: numOrNull(h.aum) ?? 0, sipBook: numOrNull(h.sipBook) ?? 0, equityPct: numOrNull(h.equityPct), equityValue: numOrNull(h.equityValue) ?? 0 } : null,
    band,
    goals: (Array.isArray(raw.goals) ? raw.goals : []).filter(isObj).filter((g: any) => str(g.name)).map((g: any) => ({ name: String(g.name), targetYear: numOrNull(g.targetYear) })),
    stage: str(raw.stage),
  };
}
