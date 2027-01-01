/**
 * leads.intended_amount is TEXT: older and imported leads carry whatever was
 * typed. What is typed now is stored as a plain rupee figure, and nothing
 * reads the column with a bare cast — one lead holding "1.2.3" failed every
 * dashboard that added the column up.
 */

import { sql } from "drizzle-orm";

export const LEAD_AMOUNT_ERROR = "Enter the amount as a number, e.g. 500000.";

const UNITS: Record<string, number> = {
  k: 1e3, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crs: 1e7, crore: 1e7, crores: 1e7,
};

/** What was typed, as rupees: "2,00,000" and "2 lakh" are "200000", blank is null, anything else is refused. */
export function leadAmountInput(typed: unknown): string | null {
  const t = String(typed ?? "").toLowerCase().replace(/^\s*rs\.?/, "").replace(/[₹,\s]/g, "");
  if (!t) return null;
  const m = /^(\d+(?:\.\d+)?|\.\d+)([a-z]*)$/.exec(t);
  const unit = m ? (m[2] ? UNITS[m[2]] : 1) : undefined;
  const amount = m && unit ? Math.round(Number(m[1]) * unit * 100) / 100 : NaN;
  if (!(amount >= 0 && amount <= 1e12)) throw Object.assign(new Error(LEAD_AMOUNT_ERROR), { status: 400 });
  return String(amount);
}

/** The column as a number; text that is not one is NULL, never an error. `col` is code, never input. */
export function leadAmountSql(col = "intended_amount") {
  const digits = `regexp_replace(COALESCE(${col}, ''), '[^0-9.]', '', 'g')`;
  return sql.raw(`(CASE WHEN ${digits} ~ '^[0-9]+([.][0-9]*)?$' THEN ${digits}::numeric END)`);
}
