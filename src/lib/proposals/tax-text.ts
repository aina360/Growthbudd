/**
 * One wording for a switch / redemption's tax estimate (TaxEstimate, stamped
 * by lib/proposals/prepare) and a scheme's facts — the same on the CRM page,
 * the client's link and the PDF. PURE.
 */

import type { SchemeFacts, TaxEstimate } from "@/db/schema/proposals";

const money = (n: number, rupee: string) => {
  const a = Math.abs(n), sign = n < 0 ? "-" : "";
  const v = a >= 1e7 ? `${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${(a / 1e5).toFixed(2)} L` : Math.round(a).toLocaleString("en-IN");
  return `${sign}${rupee}${v}`;
};

/** Said wherever a "Redeem & repurchase" line is shown to the client. */
export const REPURCHASE_NOTE = "The money reaches your bank first, usually in 2 to 3 working days, and is then invested in the new scheme.";
export const SIP_CHANGE_NOTE = "Your units stay invested. Only the future instalments change.";
export const SIP_STOP_NOTE = "Your units stay invested. Only the future instalments stop.";

/** "Estimated gain ₹1.20 L (₹95,000 long-term, ₹25,000 short-term), taxed at equity rates." */
export function taxText(t: TaxEstimate | null | undefined, rupee = "₹"): string | null {
  if (!t || !(t.amount > 0)) return null;
  const parts = [`Estimated ${t.gain >= 0 ? "gain" : "loss"} on ${money(t.amount, rupee)}: ${money(Math.abs(t.gain), rupee)}`];
  if (t.gain > 0 && t.ltGain > 0 && t.stGain > 0) parts[0] += ` (${money(t.ltGain, rupee)} long-term, ${money(t.stGain, rupee)} short-term)`;
  else if (t.gain > 0) parts[0] += t.stGain > 0 ? " (short-term)" : " (long-term)";
  if (t.gain > 0) parts.push(t.equity ? "taxed at equity rates" : "taxed at the slab rate");
  if (t.incomplete) parts.push("purchase history incomplete, so the gain may be higher");
  parts.push("check the exit load before acting");
  return `${parts.join("; ")}.`;
}

/** "Expense ratio 1.62% · Benchmark NIFTY 500 TRI" — from the firm's own review. */
export function factsText(f: SchemeFacts | null | undefined): string | null {
  if (!f) return null;
  const parts = [
    f.expenseRatioPct != null ? `Expense ratio ${f.expenseRatioPct}%` : null,
    f.benchmark ? `Benchmark ${f.benchmark}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
