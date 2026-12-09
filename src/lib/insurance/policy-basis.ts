/**
 * "Individual / Floater Policy" on health policies — one firm's way of asking
 * the sum insured (Ahpal, 2026-12-05). Behind the per-firm flag
 * `insuranceIndividualFloater`.
 *
 * Floater: one sum insured for the whole policy. Individual: each insured
 * member has their own, and the policy's sum insured is their total, so the
 * register and dashboards keep reading one column.
 *
 * The choice is `details.familyFloater` — what the "Family floater" box and the
 * importers already write; a member's figure is `details.insuredMembers[].sumInsured`.
 *
 * Plain module — imported by server pages and "use client" forms alike.
 */

export const POLICY_BASIS_FLAG = "insuranceIndividualFloater";
export const POLICY_BASIS_LABEL = "Individual / Floater Policy";

/** The types whose form has "Insured member details". */
const MEMBER_DETAIL_TYPES = new Set(["health", "critical_illness", "group_health"]);
export const hasMemberDetails = (policyType: string): boolean => MEMBER_DETAIL_TYPES.has(policyType);

export const asksPolicyBasis = (flagOn: boolean, policyType: string): boolean => flagOn && hasMemberDetails(policyType);

/** "" = not chosen yet (the form then asks the sum insured as it always has). */
export type PolicyBasis = "" | "individual" | "floater";

export const policyBasis = (details: Record<string, unknown> | null | undefined): PolicyBasis =>
  details?.familyFloater === true ? "floater" : details?.familyFloater === false ? "individual" : "";

/** What `details.familyFloater` holds for a choice. */
export const floaterValue = (basis: string): boolean | undefined =>
  basis === "floater" ? true : basis === "individual" ? false : undefined;

/** The members' sums insured added up; null when no member has one. */
export function memberSumTotal(rows: unknown): number | null {
  if (!Array.isArray(rows)) return null;
  let total: number | null = null;
  for (const r of rows as Record<string, unknown>[]) {
    const raw = r?.sumInsured;
    // A table cell may hold an extracted { value } object.
    const text = raw && typeof raw === "object" ? (raw as { value?: unknown }).value : raw;
    const cleaned = String(text ?? "").replace(/[₹,\s]/g, "");
    const n = cleaned === "" ? NaN : Number(cleaned);
    if (Number.isFinite(n) && n >= 0) total = (total ?? 0) + n;
  }
  return total;
}
