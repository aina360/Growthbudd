/**
 * Zod input schemas + total/asset-breakup computation shared by the Business
 * Closing Entry create + update routes.
 */

import { z } from "zod";
import {
  BUSINESS_ENTRY_STATUSES,
  TXN_TYPES,
  TXN_FREQUENCIES,
  ASSET_CLASSES,
} from "@/db/schema/business_entries";
import { classifyAssetClass, type AssetClass } from "./asset-class";
import { ENTRY_BUSINESS_TYPES, ENTRY_TRANSACTION_TYPES } from "./entry-options";
import { LINE_REMARKS_MAX } from "./line-limits";
import { PREFERRED_BANK_MAX } from "@/lib/investors/bank-choice";
import { PAN_PROBLEM, panProblem } from "@/lib/leads/pan-field";

/** A typed SIP day is read the way a person means it: " 04 " is 4, a blank is none. Anything else is left for the rule to refuse. */
export function cleanSipDay(v: unknown): unknown {
  if (typeof v === "number" && Number.isInteger(v)) return String(v);
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (t === "") return null;
  return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, "") : t;
}

/** A PAN typed on the entry (flag businessEntryPan): spaces and case are forgiven, a blank is none. */
export const entryPanInput = z.preprocess(
  (v) => (typeof v === "string" ? v.replace(/\s+/g, "").toUpperCase() || null : v),
  z.string().refine((v) => panProblem(v) === null, PAN_PROBLEM).nullish(),
);

export const LineInput = z.object({
  schemeCode: z.string().max(40).nullish(),
  schemeName: z.string().min(1).max(250),
  amcName: z.string().max(150).nullish(),
  assetCategory: z.string().max(150).nullish(),
  assetClass: z.enum(ASSET_CLASSES).nullish(),
  txnType: z.enum(TXN_TYPES).default("lumpsum"),
  /** A firm's own label for this line's type (lib/business/zoho-types.ts). */
  typeLabel: z.string().trim().max(60).nullish(),
  amount: z.number().min(0).max(1e13),
  units: z.number().min(0).nullish(),
  /** A redemption of every unit held. Then `units` is not needed. */
  allUnits: z.boolean().optional(),
  frequency: z.enum(TXN_FREQUENCIES).nullish(),
  /** Recurring SIP installment day / ECS date — day of month 1..28. */
  sipDate: z.preprocess(
    cleanSipDay,
    z.string().regex(/^([1-9]|1\d|2[0-8])$/, "SIP date must be a day from 1 to 28").nullish(),
  ),
  /** The SIP's start date (firm flag sipStartDate). Blank = none. */
  sipStartDate: z.preprocess((v) => (v === "" ? null : v), z.string().date("SIP start date must be a real date").nullish()),
  /** The SIP reminder date (firm flag sipEntryDates). Blank = none. */
  sipReminderDate: z.preprocess((v) => (v === "" ? null : v), z.string().date("SIP reminder date must be a real date").nullish()),
  /** A "SIP Pause" line: months paused and the date the pause begins. The start-again date is worked out from them. */
  sipPauseMonths: z.preprocess((v) => (v === "" ? null : v), z.number().int().min(1, "SIP Pause (Months) is 1 to 12").max(12, "SIP Pause (Months) is 1 to 12").nullish()),
  sipPauseDate: z.preprocess((v) => (v === "" ? null : v), z.string().date("Pause Date must be a real date").nullish()),
  fromSchemeCode: z.string().max(40).nullish(),
  fromSchemeName: z.string().max(250).nullish(),
  fromAssetClass: z.enum(ASSET_CLASSES).nullish(),
  folioNo: z.string().max(60).nullish(),
  /** The bank to use (firm flag preferredBankChoice). Kept on Additional purchase, Redemption and SIP lines. */
  preferredBank: z.string().trim().max(PREFERRED_BANK_MAX).nullish(),
  /** The row's remarks. */
  notes: z.string().max(LINE_REMARKS_MAX).nullish(),
});
export type LineInputT = z.infer<typeof LineInput>;

export const EntryInput = z.object({
  investorId: z.string().uuid().nullish(),
  clientName: z.string().min(1).max(200),
  /** A built-in type or one the firm added; the routes check it against the list. */
  productType: z.string().trim().min(1).max(80).default("mutual_fund"),
  platform: z.string().max(80).nullish(),
  chequeNo: z.string().trim().max(40).nullish(),
  /** The client's bank (firm flag businessEntryBank). */
  clientBank: z.string().trim().max(PREFERRED_BANK_MAX).nullish(),
  /** A PAN typed on the entry (firm flag businessEntryPan). */
  pan: entryPanInput,
  chequeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  /** Physical or online (firm flag entryTransactionType). */
  transactionType: z.enum(ENTRY_TRANSACTION_TYPES).nullish(),
  /** Liquid, equity or liquid to equity (firm flag entryBusinessType). */
  businessType: z.enum(ENTRY_BUSINESS_TYPES).nullish(),
  /** Associate Name (firm flag entryAssociateName). */
  associateName: z.string().trim().max(80).nullish(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(BUSINESS_ENTRY_STATUSES).default("draft"),
  rmId: z.string().uuid().nullish(),
  amcName: z.string().max(150).nullish(),
  folioNo: z.string().max(60).nullish(),
  notes: z.string().max(4000).nullish(),
  lines: z.array(LineInput).min(1).max(100),
  /** A NEW entry may book several products at once: each becomes its own
   *  entry (same client, date, RM, status), so every report, target and RTA
   *  check still sees one product per entry. When given, it replaces
   *  productType / amcName / lines above. */
  products: z
    .array(z.object({
      productType: z.string().trim().min(1).max(80),
      amcName: z.string().max(150).nullish(),
      lines: z.array(LineInput).min(1).max(100),
    }))
    .min(1).max(12).optional(),
});
export type EntryInputT = z.infer<typeof EntryInput>;

/** Resolve each line's normalised asset class (explicit override → classify). */
export function normalizeLine(l: LineInputT): LineInputT & { assetClass: AssetClass; fromAssetClass: AssetClass | null } {
  const assetClass = (l.assetClass as AssetClass | null | undefined) ?? classifyAssetClass(l.assetCategory, l.schemeName);
  const fromAssetClass =
    (l.fromAssetClass as AssetClass | null | undefined) ??
    (l.fromSchemeName ? classifyAssetClass(undefined, l.fromSchemeName) : null);
  return { ...l, assetClass, fromAssetClass };
}

const IN_TO_LIQUID = new Set(["lumpsum", "additional_purchase", "switch", "stp"]);
const OUT_OF_LIQUID = new Set(["swp", "redemption"]);

export function computeTotals(lines: Array<ReturnType<typeof normalizeLine>>): {
  total: number;
  assetBreakup: Record<string, number>;
  liquidIn: number;
  liquidOut: number;
  liquidNet: number;
} {
  let total = 0;
  let liquidIn = 0;
  let liquidOut = 0;
  const assetBreakup: Record<string, number> = {};
  for (const l of lines) {
    const amt = Number(l.amount) || 0;
    total += amt;
    assetBreakup[l.assetClass] = (assetBreakup[l.assetClass] ?? 0) + amt;
    if (l.assetClass === "liquid" && IN_TO_LIQUID.has(l.txnType)) liquidIn += amt;
    if (
      (l.assetClass === "liquid" && OUT_OF_LIQUID.has(l.txnType)) ||
      (l.fromAssetClass === "liquid" && (l.txnType === "switch" || l.txnType === "stp"))
    ) {
      liquidOut += amt;
    }
  }
  return { total, assetBreakup, liquidIn, liquidOut, liquidNet: liquidIn - liquidOut };
}
