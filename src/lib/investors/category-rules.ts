/**
 * Automatic client categories (the firm's request of 2026-12-18).
 *
 * A firm may let the CRM set Category A / B / C … itself, from the money the
 * household holds with it:
 *   - a FAMILY HEAD is graded on the whole family — every live member's AUM
 *     added up, and every live member's monthly SIP book;
 *   - a client in NO family is graded on their own AUM and SIP;
 *   - a family MEMBER (not the head) is never graded: their category is left
 *     as it is (the firm's rule).
 *
 * The firm picks the basis — Family AUM, Family SIP book, or either (a
 * household reaching a category on either figure gets it) — and, for each
 * category, the figure it starts at. Categories are tried in the firm's order
 * (A first); the first one reached wins, and the LAST active category takes
 * everyone else, so every graded client lands somewhere. Stored on
 * tenants.family_settings.categoryRule. Pure: no database here.
 */

import type { CategoryRow } from "./client-categories";
import { categoryCode, categoryLabels } from "./client-categories";

export type CategoryBasis = "aum" | "sip" | "either";
export const CATEGORY_BASES: { value: CategoryBasis; label: string }[] = [
  { value: "aum", label: "Family AUM" },
  { value: "sip", label: "Family SIP book" },
  { value: "either", label: "AUM or SIP" },
];

/** Where a category starts: rupees of AUM, rupees a month of SIP. Null = not used. */
export type CategoryBand = { minAum: number | null; minSip: number | null };

export type CategoryRule = {
  enabled: boolean;
  basis: CategoryBasis;
  bands: Record<string, CategoryBand>;
};

/** A firm that switches it on starts from the CRM's usual wealth tiers. */
export const SUGGESTED_BANDS: CategoryBand[] = [
  { minAum: 5_00_00_000, minSip: 5_00_000 }, // ₹5 Cr · ₹5 L a month
  { minAum: 1_00_00_000, minSip: 1_00_000 }, // ₹1 Cr · ₹1 L a month
  { minAum: 25_00_000, minSip: 25_000 }, // ₹25 L · ₹25k a month
];

const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** The stored rule, or the off state; anything malformed reads as unset. */
export function readCategoryRule(raw: unknown): CategoryRule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const basis = CATEGORY_BASES.some((b) => b.value === r.basis) ? (r.basis as CategoryBasis) : "either";
  const bands: Record<string, CategoryBand> = {};
  const src = (r.bands && typeof r.bands === "object" ? r.bands : {}) as Record<string, any>;
  for (const [k, v] of Object.entries(src)) {
    const code = categoryCode(k);
    if (code) bands[code] = { minAum: money(v?.minAum), minSip: money(v?.minSip) };
  }
  return { enabled: r.enabled === true, basis, bands };
}

export type LadderStep = { code: string; label: string; minAum: number | null; minSip: number | null; catchAll: boolean };

/**
 * The firm's active categories in order, each with where it starts. The last
 * one is the catch-all. A category above it with no figure for the basis is
 * listed but never given automatically.
 */
export function categoryLadder(rule: CategoryRule, rows: CategoryRow[] | null | undefined): LadderStep[] {
  const labels = categoryLabels(rows);
  const active = (rows ?? [])
    .filter((r) => r.isActive && categoryCode(r.key))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.key.localeCompare(b.key));
  const codes = active.length ? active.map((r) => r.key.trim().toUpperCase()) : Object.keys(labels);
  return codes.map((code, i) => {
    const last = i === codes.length - 1;
    const b = rule.bands[code] ?? { minAum: null, minSip: null };
    return {
      code,
      label: labels[code] ?? code,
      minAum: last || rule.basis === "sip" ? null : b.minAum,
      minSip: last || rule.basis === "aum" ? null : b.minSip,
      catchAll: last,
    };
  });
}

/** True when the step can be reached at all (the catch-all always is). */
export const stepUsable = (s: LadderStep) => s.catchAll || s.minAum !== null || s.minSip !== null;

/** The category a household with this AUM and monthly SIP gets. */
export function pickCategory(ladder: LadderStep[], aum: number, sip: number): string | null {
  for (const s of ladder) {
    if (s.catchAll) return s.code;
    if ((s.minAum !== null && aum >= s.minAum) || (s.minSip !== null && sip >= s.minSip)) return s.code;
  }
  return null;
}

/**
 * What is wrong with a ladder before it is saved, or null. A category must
 * start higher than the one below it, or the lower one could never be reached
 * by a household that qualifies for both.
 */
export function ladderProblem(ladder: LadderStep[], basis: CategoryBasis): string | null {
  if (ladder.length < 2) return "Add at least two active categories to grade clients automatically.";
  const graded = ladder.filter((s) => !s.catchAll);
  if (!graded.some((s) => s.minAum !== null || s.minSip !== null)) {
    return `Give at least one category a starting ${basis === "sip" ? "SIP book" : basis === "aum" ? "AUM" : "AUM or SIP book"}.`;
  }
  for (const field of ["minAum", "minSip"] as const) {
    const set = graded.filter((s) => s[field] !== null);
    for (let i = 1; i < set.length; i++) {
      if ((set[i][field] as number) >= (set[i - 1][field] as number)) {
        const what = field === "minAum" ? "AUM" : "SIP book";
        return `${set[i - 1].label} must start at a higher ${what} than ${set[i].label}.`;
      }
    }
  }
  return null;
}
