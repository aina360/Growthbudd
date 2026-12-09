/**
 * Life Insurance and General Insurance — the two sides of the Insurance module
 * (2026-11-30, for every firm). Defined once here so the sidebar, the policy
 * lists, renewals, claims, protection gap, commission, exports and the policy
 * form can never disagree about which side a record is on.
 *
 * The side is NOT a column: it follows the policy type. Life is the five life
 * types; General is EVERY other type — health and critical illness included, and
 * anything unrecognised — so each policy is on exactly one side and the two
 * lists add up to the whole register.
 *
 * Not the same split as Personal / Commercial Lines (lib/insurance/book.ts),
 * which the dashboards use for MIS.
 *
 * Plain module — imported by server pages and "use client" forms alike. The SQL
 * twins are in segment-sql.ts.
 */

export const SEGMENTS = ["life", "general"] as const;
export type Segment = (typeof SEGMENTS)[number];

export const LIFE_TYPES = ["term", "ulip", "endowment", "money_back", "life_other"] as const;

/** The General side's known types, in the policy form's order. */
export const GENERAL_TYPES = [
  "health", "critical_illness", "personal_accident", "motor", "travel", "home", "fire", "marine",
  "burglary", "workmen_comp", "group_personal_accident", "group_health", "general_other",
] as const;

export const SEGMENT_LABEL: Record<Segment, string> = { life: "Life Insurance", general: "General Insurance" };

/** The type a new policy of that side starts on. */
export const DEFAULT_TYPE: Record<Segment, string> = { life: "term", general: "health" };

export const isSegment = (v: unknown): v is Segment => v === "life" || v === "general";

/** A ?segment= value; anything else means "both sides". */
export const parseSegment = (v: unknown): Segment | null => (isSegment(v) ? v : null);

export function segmentOfType(policyType: string | null | undefined): Segment {
  return (LIFE_TYPES as readonly string[]).includes(policyType ?? "") ? "life" : "general";
}

export const typesOfSegment = (s: Segment): readonly string[] => (s === "life" ? LIFE_TYPES : GENERAL_TYPES);

/* ───────────────────────────── links ───────────────────────────── */

/** The policy list: a side's own page, or the combined register the dashboards open. */
export const registerHref = (s: Segment | null): string => (s ? `/dashboard/insurance/${s}` : "/dashboard/insurance");

/** `href` carrying the side, for the pages both sides share. */
export function withSegment(href: string, s: Segment | null): string {
  if (!s) return href;
  const [path, hash] = href.split("#");
  const out = `${path}${path.includes("?") ? "&" : "?"}segment=${s}`;
  return hash ? `${out}#${hash}` : out;
}

/** A page's title: "Life Insurance Renewals", or `combined` when no side is chosen. */
export const segmentTitle = (s: Segment | null, page: string, combined: string): string =>
  s ? `${SEGMENT_LABEL[s]} ${page}`.trim() : combined;

export type InsuranceTab = { href: string; label: string; exact?: boolean };

/** The tab bar of the Insurance module, staying on the side the person is on. */
export function insuranceTabs(s: Segment | null): InsuranceTab[] {
  return [
    { href: registerHref(s), label: "Policies", exact: true },
    { href: withSegment("/dashboard/insurance/renewals", s), label: "Renewals" },
    { href: withSegment("/dashboard/insurance-claims", s), label: "Claims", exact: false },
    { href: withSegment("/dashboard/insurance/protection-gap", s), label: "Protection gap" },
    { href: withSegment("/dashboard/insurance/commission", s), label: "Commission" },
  ];
}
