/**
 * Sending the firm's own suitability note to a client whose portfolio has no
 * value in the CRM yet — a new client, or a transaction the registrar's file has
 * not brought in. The template is not changed: the person sending it gives the
 * schemes (picked from the Scheme Master, or typed), and they go in as that one
 * send's variables. The equity share is worked out from those schemes, never
 * typed; when it cannot be, its row is left out of this send. The risk profile
 * and its usual range come from the record.
 *
 * Pure: the popup, the template list and the tests share it.
 */

import { z } from "zod";
import { emailDate } from "@/lib/comms/record-email";
import { assetClassOf } from "@/lib/investors/asset-class";

export const EQUITY_FIELD = "suitability.equity_pct";
export const SCHEME_LIST_FIELD = "suitability.scheme_list";
/** Set on a send whose equity share cannot be worked out: leave that row out. */
export const OMIT_EQUITY_FIELD = "suitability.omit_equity";

/** Does this template state the client's equity share? Those need a figure the CRM may not have. */
export function quotesEquityExposure(body: unknown): boolean {
  return JSON.stringify(body ?? {}).includes(EQUITY_FIELD);
}

/**
 * A second template this screen briefly installed. The firm's original note is
 * the one that is sent, so a copy left behind is not offered in the send dialogs.
 */
export const RETIRED_TEMPLATE_KEY = "suitability_new_investment";

export const MAX_SCHEMES = 10;

export const INVESTMENT_TYPES = ["sip", "lumpsum", "stp", "switch"] as const;
export type InvestmentType = (typeof INVESTMENT_TYPES)[number];
export const INVESTMENT_TYPE_LABEL: Record<InvestmentType, string> = { sip: "SIP", lumpsum: "Lumpsum", stp: "STP", switch: "Switch" };

const blank = (v: unknown) => (v === "" || v === null ? undefined : v);

export const SuitabilityDetails = z.object({
  schemes: z
    .array(
      z.object({
        name: z.string().trim().min(2, "Enter the scheme name.").max(200),
        type: z.preprocess(blank, z.enum(INVESTMENT_TYPES).optional()),
        amount: z.preprocess(blank, z.coerce.number().positive("The amount must be more than zero.").max(1_000_000_000_000).optional()),
        date: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()),
        /** The Scheme Master's category; absent for a name typed by hand. */
        category: z.preprocess(blank, z.string().max(200).optional()),
      })
    )
    .min(1, "Add at least one scheme.")
    .max(MAX_SCHEMES),
});
export type SuitabilityDetails = z.infer<typeof SuitabilityDetails>;

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** One plain-text line per scheme: merge values are HTML-escaped, and line breaks are kept. */
export function schemeLine(s: SuitabilityDetails["schemes"][number]): string {
  const money = s.amount ? rupees(s.amount) : "";
  const kind = s.type ? INVESTMENT_TYPE_LABEL[s.type] : "";
  const parts = [s.name.trim()];
  if (kind || money) parts.push(kind && money ? `${kind} of ${money}` : kind || money);
  if (s.date) parts.push(`dated ${emailDate(s.date)}`);
  return parts.join(" · ");
}

/**
 * The equity share of the schemes given, counted as the CRM counts a portfolio
 * (equity whole, hybrid half, debt none; lib/investors/asset-class). Only when
 * every scheme can be counted — a share of some of them would be a wrong figure.
 */
export function equityShare(
  schemes: Array<{ name?: string; category?: string | null; amount?: number | string | null }>
): { pct: number } | { pct: null; why: string } {
  let total = 0;
  let equity = 0;
  for (const s of schemes) {
    const name = (s.name ?? "").trim() || "a scheme";
    if (!s.category) return { pct: null, why: `${name} is not picked from the Scheme Master` };
    const kind = assetClassOf(s.category);
    if (kind === "other") return { pct: null, why: `the Scheme Master does not say whether ${name} is equity or debt` };
    const amount = Number(s.amount);
    if (!(amount > 0)) return { pct: null, why: `${name} has no amount` };
    total += amount;
    equity += kind === "equity" ? amount : kind === "hybrid" ? amount / 2 : 0;
  }
  return total > 0 ? { pct: Math.round((equity / total) * 100) } : { pct: null, why: "no scheme is given" };
}

/**
 * The same template without the comparison-table rows that state the equity
 * share; null when the template states it anywhere else (it cannot be cut out
 * of a sentence).
 */
export function withoutEquityRows<T>(body: T): T | null {
  const b = body as { blocks?: Array<{ type?: string; rows?: unknown[] }> } | null;
  if (!b?.blocks) return quotesEquityExposure(body) ? null : body;
  const next = {
    ...b,
    blocks: b.blocks.map((block) =>
      block.type === "data_table" && block.rows
        ? { ...block, rows: block.rows.filter((row) => !quotesEquityExposure(row)) }
        : block
    ),
  } as T;
  return quotesEquityExposure(next) ? null : next;
}

/** The values for the template's own fields. `profiledOn` is what the record has, if anything. */
export function suitabilityEmailVariables(d: SuitabilityDetails, profiledOn: string | null): Record<string, string> {
  const share = equityShare(d.schemes);
  const equity: Record<string, string> = share.pct === null ? { [OMIT_EQUITY_FIELD]: "yes" } : { [EQUITY_FIELD]: String(share.pct) };
  return {
    [SCHEME_LIST_FIELD]: d.schemes.map(schemeLine).join("\n"),
    ...equity,
    // A row of the note: a dash reads better than an empty cell.
    ...(profiledOn ? {} : { "risk.profiled_on": "—" }),
  };
}
