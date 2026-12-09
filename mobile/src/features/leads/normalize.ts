/**
 * Leads as the screens can draw them, whatever production sends. A firm's
 * data is messier than a demo's: imported leads with no stage, a name or an
 * amount left blank, a page with no `leads` key, a prerequisite list missing.
 * Each shape is made safe here, once, at the boundary — so a render never
 * calls `.length`, `.map` or `.trim` on something that isn't there.
 *
 * A null stays null: an absent amount is not ₹0.
 */

import type { Lead } from "./api";
import type { Prereq, MissingField } from "./journey";

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
/** A trimmed string, or null for blank / non-text. Numbers are kept as their text. */
export const str = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() ? v : null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
};
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : isObj(x) ? str(x.label ?? x.name ?? x.value) : str(x))).filter((x): x is string => !!x) : [];
const intOrNull = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};

/** One lead row (GET /api/leads, /full's `lead`). Drops nothing it doesn't understand. */
export function normalizeLead(raw: unknown): Lead | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !raw.id) return null;
  return {
    ...raw,
    id: raw.id,
    name: str(raw.name),
    email: str(raw.email),
    phone: str(raw.phone),
    pan: str(raw.pan),
    city: str(raw.city),
    source: str(raw.source),
    stage: str(raw.stage),
    pipelineStage: str(raw.pipelineStage),
    score: raw.score ?? null,
    leadScore: intOrNull(raw.leadScore),
    scoreBand: str(raw.scoreBand)?.toLowerCase() ?? null,
    intendedAmount: str(raw.intendedAmount),
    expectedBusinessAmount: str(raw.expectedBusinessAmount),
    leadType: str(raw.leadType),
    ownerName: str(raw.ownerName),
    lastContactAt: str(raw.lastContactAt),
    nextFollowUpAt: str(raw.nextFollowUpAt),
    convertedInvestorId: str(raw.convertedInvestorId),
    convertedAt: str(raw.convertedAt),
    lostReason: str(raw.lostReason),
    notes: str(raw.notes),
    interestProducts: strList(raw.interestProducts),
    tags: strList(raw.tags),
    profile: isObj(raw.profile) ? raw.profile : {},
  } as Lead;
}

/** A page of GET /api/leads — `leads` always an array of usable rows, `total` a number. */
export function normalizeLeadPage(raw: unknown): { leads: Lead[]; total: number; page?: number; limit?: number } {
  const r = isObj(raw) ? raw : {};
  const leads = (Array.isArray(r.leads) ? r.leads : []).map(normalizeLead).filter((l): l is Lead => !!l);
  const total = Number(r.total);
  return { leads, total: Number.isFinite(total) && total >= 0 ? total : leads.length, page: r.page, limit: r.limit };
}

/** GET /api/leads/[id]/full — null when there is no lead in it (the screen shows its error). */
export function normalizeLeadFull(raw: unknown): {
  lead: Lead; owner: { id?: string; name: string | null; email?: string | null } | null;
  tasks: any[]; communications: any[]; latestRisk: any; latestProposal: any;
  stats: { daysAsLead: number | null; messages: number; openTasks: number };
} | null {
  if (!isObj(raw)) return null;
  const lead = normalizeLead(raw.lead);
  if (!lead) return null;
  const tasks = (Array.isArray(raw.tasks) ? raw.tasks : []).filter((t: unknown) => isObj(t) && t.id);
  const communications = (Array.isArray(raw.communications) ? raw.communications : []).filter((c: unknown) => isObj(c) && c.id);
  const st = isObj(raw.stats) ? raw.stats : {};
  return {
    lead,
    owner: isObj(raw.owner) ? { ...raw.owner, name: str(raw.owner.name) } : null,
    tasks,
    communications,
    latestRisk: raw.latestRisk ?? null,
    latestProposal: raw.latestProposal ?? null,
    stats: {
      daysAsLead: intOrNull(st.daysAsLead),
      messages: intOrNull(st.messages) ?? communications.length,
      openTasks: intOrNull(st.openTasks) ?? tasks.filter((t: any) => t.status !== "completed").length,
    },
  };
}

/** GET …/blueprint/can-advance — `items` and `missingFields` always arrays of usable rows. */
export function normalizeCanAdvance(raw: unknown): { ok: boolean; items: Prereq[]; missingFields: MissingField[] } {
  const r = isObj(raw) ? raw : {};
  const items: Prereq[] = (Array.isArray(r.items) ? r.items : []).filter(isObj).map((p: any) => ({
    label: str(p.label) ?? "A step before this one",
    satisfied: !!p.satisfied,
    ...(str(p.hint) ? { hint: str(p.hint)! } : {}),
    ...(isObj(p.cta) && typeof p.cta.href === "string" ? { cta: { href: p.cta.href, label: str(p.cta.label) ?? "Open" } } : {}),
  }));
  const missingFields: MissingField[] = (Array.isArray(r.missingFields) ? r.missingFields : [])
    .filter((f: unknown) => isObj(f) && typeof f.key === "string" && f.key)
    .map((f: any) => {
      const options = strList(f.options);
      return { key: f.key, label: str(f.label) ?? f.key, type: str(f.type) ?? "text", ...(options.length ? { options } : {}) };
    });
  // ok only when the server said so AND nothing is unmet.
  return { ok: r.ok === true && items.every((p) => p.satisfied), items, missingFields };
}

/**
 * The lead's money in one number: the intended amount when it is a plain
 * number (the row has always shown it first), else the expected business.
 * Null when neither is — "5-10 lakh" typed years ago is not ₹5.
 */
export function leadAmountValue(lead: { intendedAmount?: unknown; expectedBusinessAmount?: unknown }): number | null {
  for (const v of [lead.intendedAmount, lead.expectedBusinessAmount]) {
    if (v == null) continue;
    const s = String(v).replace(/[₹,\s]/g, "");
    if (!/^\d+(\.\d+)?$/.test(s)) continue;
    const n = Number(s);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}
