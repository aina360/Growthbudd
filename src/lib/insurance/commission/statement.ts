/**
 * Matching an insurer's commission statement: each line of the Excel / CSV to
 * that policy's pending payin. Pure; the API reads the file and writes the rows.
 */

import { round2 } from "./core";

export type StatementColumns = { policy: string; amount: string; date: string; reference: string };
export type StatementLine = { row: number; policyNumber: string; amount: number; date: string | null; reference: string };
export type PendingPayin = { id: string; policyNumbers: Array<string | null>; amount: number; holder: string | null };
export type Matched = { line: StatementLine; id: string; holder: string | null; expected: number; received: number; difference: number };
export type Unmatched = { line: StatementLine; why: string };

/** The statement's columns by their names: the first that fits, best words first. */
export function guessColumns(headers: string[]): StatementColumns {
  const find = (...tries: Array<(h: string) => boolean>) => {
    for (const t of tries) { const hit = headers.find((h) => t(h.toLowerCase())); if (hit) return hit; }
    return "";
  };
  const notMoney = /rate|%|type|code|date|policy|premium|gst|tds|tax/;
  return {
    policy: find((h) => /polic/.test(h) && /no\b|no\.|num|#/.test(h) && !/holder|name|date|type/.test(h), (h) => /polic/.test(h) && !/holder|name|date|type|premium/.test(h)),
    amount: find(
      (h) => /commission|brokerage/.test(h) && /amount|amt|paid|payable|net/.test(h) && !/rate|%|date/.test(h),
      (h) => /commission|brokerage/.test(h) && !notMoney.test(h),
      (h) => /amount|amt|\bnet\b/.test(h) && !notMoney.test(h),
    ),
    date: find((h) => /(paid|payment|settle|statement|credit).*date|date.*(paid|payment|settle|credit)/.test(h), (h) => /date/.test(h) && !/start|risk|issue|birth|expir|renew|incept|from|\bto\b/.test(h)),
    reference: find((h) => /\bref|utr|cheque|chq|voucher/.test(h)),
  };
}

/** Policy numbers are compared without spaces, slashes, dashes or case. */
export const normPolicyNo = (v: unknown): string => String(v ?? "").toUpperCase().replace(/[\s/\\-]+/g, "");

/** "1,234.50", "Rs. 1,234", "(1,234)", "1,234 Dr" → rupees; 0 when it is not a number. */
export function parseAmount(v: unknown): number {
  const t = String(v ?? "").trim().replace(/^([(-]?)\s*(?:rs\.?|inr|₹)\s*/i, "$1");
  const n = Number((/\d[\d,]*(?:\.\d+)?|\.\d+/.exec(t)?.[0] ?? "0").replace(/,/g, ""));
  return round2(/^\(.*\)$|^-|-$|\bdr\.?$/i.test(t) ? -n : n);
}

/**
 * Each line to one pending payin of that policy, the earliest due first and
 * each used once. A deduction in the statement only settles a clawback.
 * `pending` comes in that order.
 */
export function matchStatement(lines: StatementLine[], pending: PendingPayin[]): { matched: Matched[]; unmatched: Unmatched[] } {
  const byNo = new Map<string, PendingPayin[]>();
  for (const p of pending) for (const no of new Set(p.policyNumbers.map(normPolicyNo))) if (no) (byNo.get(no) ?? byNo.set(no, []).get(no)!).push(p);
  const used = new Set<string>();
  const matched: Matched[] = [], unmatched: Unmatched[] = [];
  for (const line of lines) {
    const no = normPolicyNo(line.policyNumber);
    if (!no || !line.amount) { unmatched.push({ line, why: no ? "No amount" : "No policy number" }); continue; }
    const hit = (byNo.get(no) ?? []).find((p) => !used.has(p.id) && (p.amount < 0) === (line.amount < 0));
    if (!hit) { unmatched.push({ line, why: "No pending payin for this policy" }); continue; }
    used.add(hit.id);
    matched.push({ line, id: hit.id, holder: hit.holder, expected: hit.amount, received: line.amount, difference: round2(line.amount - hit.amount) });
  }
  return { matched, unmatched };
}
