/**
 * The sidebar's two Insurance items (Life Insurance, General Insurance, for
 * every firm, 2026-11-30) and the two rules they need that no other item does.
 * Plain module — the server layout and the client sidebar both read it.
 */

import { parseSegment, registerHref } from "@/lib/insurance/segment";

/** The single item both replaced. It is still the ACCESS key of both: grants,
 *  package feature lists, Module Controls and people's module lists are stored
 *  under it, so whoever had Insurance has both and nobody else gains one. */
export const INSURANCE_NAV_KEY = "/dashboard/insurance";

/**
 * A saved sidebar (or pinned list) with each replaced item swapped, in place,
 * for the items that took over from it — so Life and General appear where the
 * person had Insurance, not at the bottom of a default group. Where a firm has
 * one Policies item it takes over from both of them (lib/insurance/one-policy-list.ts).
 */
export function expandReplaced(hrefs: string[], items: ReadonlyArray<{ href: string; replaces?: string | string[] }>): string[] {
  const available = new Set(items.map((i) => i.href));
  const out: string[] = [];
  for (const h of hrefs) {
    const successors = available.has(h) ? [] : items.filter((i) => [i.replaces].flat().includes(h)).map((i) => i.href);
    for (const x of successors.length ? successors : [h]) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/**
 * The item a page shared by both sides belongs to: Renewals, Claims, Protection
 * gap, Commission or a policy opened from one side carries ?segment=, and the
 * menu keeps that side highlighted. Null for any other page.
 */
export function insuranceSideItem(pathname: string, segment: string | null | undefined): string | null {
  const s = parseSegment(segment);
  if (!s) return null;
  const inModule = pathname.startsWith(`${INSURANCE_NAV_KEY}/`)
    || pathname === "/dashboard/insurance-claims" || pathname.startsWith("/dashboard/insurance-claims/");
  return inModule ? registerHref(s) : null;
}
