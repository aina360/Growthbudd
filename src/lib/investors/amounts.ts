/**
 * A client's MONEY — AUM, SIPs, folios, holdings — inside a record that is not
 * only money: the page draws no money section (`amountFields`), and a JSON
 * route returns `maskAmounts(session, body)`. Pages and routes that are ONLY
 * money are refused by path (lib/auth/money-access.ts).
 */

import { isFieldAllowed } from "@/lib/auth/field-gate";
import type { LicenseState } from "@/lib/auth/license";
import { AMOUNTS_MESSAGE, seesAmounts } from "@/lib/auth/money-access";

export { seesAmounts };

type SessionLike = { roles: string[]; permissions?: string[] | null };

/** Throws a 403-shaped error for a person who may not read clients' money. */
export function requireAmounts(session: SessionLike): void {
  if (!seesAmounts(session)) {
    throw Object.assign(new Error(AMOUNTS_MESSAGE), { status: 403 });
  }
}

/** The firm's field switches AND the person's own permission. */
export function amountFields(license: LicenseState | null | undefined, session: SessionLike) {
  const own = seesAmounts(session);
  return {
    amounts: own,
    showAum: own && isFieldAllowed(license, "investor", "aum"),
    showSip: own && (isFieldAllowed(license, "investor", "active_sip_amount") || isFieldAllowed(license, "investor", "sip")),
    showInflow: own && isFieldAllowed(license, "investor", "lifetime_inflow"),
  };
}

/** Related lists on the client page that are about the client's money. */
export const MONEY_LISTS: readonly string[] = [
  "holdings", "transactions", "sips", "business_entries", "fixed_deposits", "expected_inflows", "goals", "mutual_funds", "equity",
];

/** Figures: read as null. */
const MONEY_KEYS = new Set([
  "aum", "activeSipAmount", "active_sip_amount", "lifetimeInflow", "lifetime_inflow", "lifetimeOutflow", "lifetime_outflow",
  "aumMilestoneBand", "aum_milestone_band", "mandateAmount", "mandate_amount", "familyAum", "family_aum", "combinedAum", "combined_aum",
  "totalAum", "total_aum", "sipBook", "sip_book", "totalLumpsum", "monthlyCommitted", "wealthBand", "valuation", "churn", "exposure",
  "sipHealth", "suitability", "bands", "totalSip", "total_sip", "familySip", "family_sip",
  "converted_aum", "my_aum", "my_sip", "survivorAum",
]);
/** Lists of money records: read as empty (a count of them stays). */
const MONEY_ROWS = new Set(["folios", "sips", "goals", "transactions", "holdings", "recentTransactions", "businessEntries", "familyGoals"]);

/** Any other field named after AUM or a SIP and holding a figure (combined_sip, avgAum); a count, a date or an id stays. */
function isNamedFigure(key: string, v: unknown): boolean {
  if (typeof v !== "number" && !(typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v))) return false;
  const name = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  return /(^|_)(aum|sip)(_|$)/.test(name) && !/(^|_)(count|installments|date|day|id|clients|no|number)(_|$)/.test(name);
}

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v == null || typeof v !== "object" || v instanceof Date) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (MONEY_KEYS.has(k) || isNamedFigure(k, x)) out[k] = null;
    else if (MONEY_ROWS.has(k)) out[k] = Array.isArray(x) ? [] : typeof x === "number" ? x : null;
    else out[k] = strip(x);
  }
  return out;
}

/** The same body with every money figure blanked, for a person who may not read them. */
export function maskAmounts<T>(session: SessionLike, body: T): T {
  return seesAmounts(session) ? body : (strip(body) as T);
}
