/**
 * A proposal's recommendations measured against the client's risk profile as
 * it stands now — for the proposal email, the client's approval page and the
 * acceptance it records. Server-only (it reads the snapshot); the verdict
 * itself is aboveAppetite in fit.ts.
 */

import { loadProposalPeople } from "./members";
import { peopleOnLines, riskRuleFor } from "./members-core";
import { aboveAppetite, profileLabel, type AboveAppetite } from "./fit";

export type ProposalAppetite = {
  /** "Moderate", or null when no risk profile is on record — or when the lines
   *  are for family members with different ones. */
  profile: string | null;
  above: AboveAppetite[];
};

export async function loadProposalAppetite(
  tx: any,
  tenantId: string,
  p: { investorId?: string | null; familyId?: string | null; leadId?: string | null; products?: unknown }
): Promise<ProposalAppetite> {
  const items = Array.isArray(p.products) ? (p.products as any[]) : [];
  if (!items.some((it) => it?.kind === "mf")) return { profile: null, above: [] };
  const people = await loadProposalPeople(tx, tenantId, {
    investorId: p.investorId ?? null,
    familyId: p.familyId ?? null,
    leadId: p.leadId ?? null,
  }, items).catch(() => null);
  if (!people) return { profile: null, above: [] };
  const labels = new Set(peopleOnLines(items, people).map((s) => s.risk.bandLabel ?? profileLabel(s.risk.ruleProfile ?? s.risk.category)));
  return { profile: labels.size === 1 ? [...labels][0] : null, above: aboveAppetite(items, (it) => riskRuleFor(it, people)) };
}
