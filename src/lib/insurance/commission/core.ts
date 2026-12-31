/**
 * Insurance commission: the rules, pure, for the forms and the APIs alike.
 *
 *   payin   what the insurer pays the firm on a policy: Pending → Received
 *   payout  what the firm pays an associate or agency:  Pending → Paid
 *
 * Built for We Care (2026-12-31) from the commission module of their old
 * insurance CRM, behind the per-firm flag below. A firm without it keeps its
 * plain receipts list (insurance_commission_entries). See service.ts for what
 * happens by itself when a policy is issued, renewed or cancelled.
 */

import { z } from "zod";
import { POLICY_TYPE_LABEL } from "../book";
import { installmentOf } from "../premium";

export const COMMISSION_FLOW_FLAG = "insuranceCommissionFlow";
export const COMMISSION_PATH = "/dashboard/insurance/commission";

export const KINDS = ["payin", "payout"] as const;
export type Kind = (typeof KINDS)[number];
export const STATUSES = ["pending", "received", "paid", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];

export const KIND_LABEL: Record<Kind, string> = { payin: "Payin", payout: "Payout" };
export const KIND_LONG: Record<Kind, string> = { payin: "Payin — from the insurer", payout: "Payout — to an associate / agency" };
export const STATUS_LABEL: Record<Status, string> = { pending: "Pending", received: "Received", paid: "Paid", cancelled: "Cancelled" };
export const PARTY_LABEL: Record<Kind, string> = { payin: "Insurer", payout: "Paid to (associate / agency)" };

/** What the commission is for (the receipts list's own types). */
export const FOR_LABEL: Record<string, string> = {
  first_year: "First-year", trail_renewal: "Trail / Renewal", override: "Override", bonus: "Bonus", reward: "Reward", other: "Other",
};
const FOR_KEYS = Object.keys(FOR_LABEL) as [string, ...string[]];

/** A payin is received; a payout is paid. */
export const settledStatus = (kind: Kind): "received" | "paid" => (kind === "payin" ? "received" : "paid");
export const statusesFor = (kind: Kind): Status[] => ["pending", settledStatus(kind), "cancelled"];
export const isSettled = (s: Status): boolean => s === "received" || s === "paid";

/** A commission in full, with paise only when there are any: "₹1,234.50", "-₹800". */
export const rupees = (n: number): string =>
  `${n < 0 ? "-" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(round2(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const percent = (rate: number): string => `${Number(rate.toFixed(4))}%`;

export const round2 = (n: number): number => Math.round(n * 100) / 100;
/** The premium at the rate, in rupees and paise. */
export const amountFrom = (premium: number, rate: number): number => Math.round(premium * rate) / 100;

export const isOverdue = (c: { status: Status; dueOn: string | null }, today: string): boolean =>
  c.status === "pending" && !!c.dueOn && c.dueOn < today;

/** What came in (or went out) less what was expected; null until it has. */
export const differenceOf = (c: { status: Status; amount: number; receivedAmount: number | null }): number | null =>
  isSettled(c.status) && c.receivedAmount != null ? round2(c.receivedAmount - c.amount) : null;

/* ───────────────────────────── one commission ───────────────────────────── */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const money = z.number().finite().min(-1e12).max(1e12);
const text = (max: number) => z.string().trim().max(max, `At most ${max} characters`).nullable();

/** The form's fields. Everything is optional: an edit sends what it changes. */
export const CommissionBody = z.object({
  kind: z.enum(KINDS).optional(),
  policyId: z.string().uuid().optional(),
  party: text(160).optional(),
  basePremium: money.min(0, "The premium cannot be negative").optional(),
  rate: z.number().min(0, "The rate should be between 0 and 100 %").max(100, "The rate should be between 0 and 100 %").optional(),
  /** Left out or null: the premium × the rate. */
  amount: money.nullable().optional(),
  status: z.enum(STATUSES).optional(),
  dueOn: day.nullable().optional(),
  /** Null: as expected. */
  receivedAmount: money.nullable().optional(),
  gstAmount: money.min(0, "GST cannot be negative").optional(),
  tdsAmount: money.min(0, "TDS cannot be negative").optional(),
  settledOn: day.nullable().optional(),
  reference: text(120).optional(),
  commissionFor: z.enum(FOR_KEYS).nullable().optional(),
  periodLabel: text(60).optional(),
  remarks: text(2000).optional(),
}).strict();
export type CommissionInput = z.infer<typeof CommissionBody>;

export type CommissionValues = {
  kind: Kind; status: Status; party: string | null; basePremium: number; rate: number; amount: number; receivedAmount: number | null;
  gstAmount: number; tdsAmount: number; dueOn: string | null; settledOn: string | null; reference: string | null;
  commissionFor: string | null; periodLabel: string | null; remarks: string | null;
};

/** What the policy says about its commission. */
export type PolicyFacts = { insurer: string; associate: string | null; netPremium: number };

const blankToNull = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null);

/**
 * A commission after `input`, on top of what is stored (an edit) or of the
 * policy (a new one). The amount follows the rate until one is typed.
 */
export function mergeCommission(
  input: CommissionInput, current: CommissionValues | null, policy: PolicyFacts | null, today: string,
): { value: CommissionValues } | { error: string } {
  const kind = input.kind ?? current?.kind ?? "payin";
  const status = input.status ?? current?.status ?? "pending";
  if (status === "received" && kind !== "payin") return { error: "A payout is Paid, not Received." };
  if (status === "paid" && kind !== "payout") return { error: "A payin is Received, not Paid." };

  const basePremium = input.basePremium ?? current?.basePremium ?? policy?.netPremium ?? 0;
  const rate = input.rate ?? current?.rate ?? 0;
  const touched = input.basePremium !== undefined || input.rate !== undefined || input.amount === null;
  const amount = round2(input.amount ?? (current && !touched ? current.amount : amountFrom(basePremium, rate)));
  const settled = isSettled(status);
  if (settled && input.settledOn && input.settledOn > today) return { error: `The ${status} date cannot be in the future.` };

  const received = input.receivedAmount !== undefined ? input.receivedAmount : current?.receivedAmount ?? null;
  return {
    value: {
      kind, status, basePremium, rate, amount,
      party: input.party !== undefined ? blankToNull(input.party) : current ? current.party : blankToNull(kind === "payin" ? policy?.insurer : policy?.associate),
      receivedAmount: settled ? round2(received ?? amount) : null,
      gstAmount: input.gstAmount ?? current?.gstAmount ?? 0,
      tdsAmount: input.tdsAmount ?? current?.tdsAmount ?? 0,
      dueOn: input.dueOn !== undefined ? input.dueOn : current?.dueOn ?? null,
      settledOn: settled ? (input.settledOn ?? current?.settledOn ?? today) : null,
      reference: input.reference !== undefined ? blankToNull(input.reference) : current?.reference ?? null,
      commissionFor: input.commissionFor !== undefined ? input.commissionFor : current?.commissionFor ?? null,
      periodLabel: input.periodLabel !== undefined ? blankToNull(input.periodLabel) : current?.periodLabel ?? null,
      remarks: input.remarks !== undefined ? blankToNull(input.remarks) : current?.remarks ?? null,
    },
  };
}

/* ───────────────────────────── the policy's premium ───────────────────────────── */

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string => String(v ?? "").trim();

export type PolicyRow = {
  policyType: string; insurer: string; planName: string; annualPremium: unknown; premiumFrequency: string | null;
  details: Record<string, unknown> | null;
};

/**
 * The premium a commission is worked on, for ONE payment: the net (basic)
 * premium on the policy. With none recorded it is the premium less any GST on
 * record, and `assumed` says so.
 */
export function premiumOf(p: PolicyRow): { net: number; od: number; assumed: boolean } {
  const d = p.details ?? {};
  const net = num(d.basicPremium), od = num(d.odPremium);
  if (net > 0) return { net: round2(net), od: round2(od), assumed: false };
  return { net: Math.max(0, round2(installmentOf(num(p.annualPremium), p.premiumFrequency) - num(d.gstAmount))), od: round2(od), assumed: true };
}

export const associateOf = (p: { details: Record<string, unknown> | null }): string | null => blankToNull(str(p.details?.associate));

export const factsOf = (p: PolicyRow): PolicyFacts => ({ insurer: p.insurer, associate: associateOf(p), netPremium: premiumOf(p).net });

/** Placed through someone else ("Policy with us: No"): it earns the firm nothing. */
export const notWithUs = (p: { details: Record<string, unknown> | null }): boolean => /^no$/i.test(str(p.details?.withUs));

/** New business or a renewal, as lib/insurance/book.ts reads it. */
export const natureOf = (p: { details: Record<string, unknown> | null }): "new" | "renewal" =>
  /^(renewal|portability)$/i.test(str(p.details?.businessType)) ? "renewal" : "new";

/* ───────────────────────────── agreed rates ───────────────────────────── */

const NATURES = ["new", "renewal"] as const;
export type Nature = (typeof NATURES)[number];
export const NATURE_LABEL: Record<Nature, string> = { new: "New policies", renewal: "Renewals" };

export const RateBody = z.object({
  kind: z.enum(KINDS),
  insurer: text(160).optional(),
  product: text(120).optional(),
  party: text(160).optional(),
  nature: z.enum(NATURES).nullable().optional(),
  rate: z.number({ invalid_type_error: "Enter the rate" }).gt(0, "The rate should be between 0 and 100 %").max(100, "The rate should be between 0 and 100 %"),
  onOd: z.boolean().default(false),
  dueDays: z.number({ invalid_type_error: "Enter the days" }).int("Enter whole days").min(0, "Between 0 and 365 days").max(365, "Between 0 and 365 days").default(30),
}).strict().superRefine((v, ctx) => {
  if (v.kind === "payout" && !v.party?.trim()) ctx.addIssue({ code: "custom", path: ["party"], message: "A payout rate is for an associate or agency: enter the name." });
});
export type RateInput = z.infer<typeof RateBody>;

export type Rate = { kind: Kind; insurer: string | null; product: string | null; party: string | null; nature: Nature | null; rate: number; onOd: boolean; dueDays: number };

const lc = (v: unknown): string => str(v).toLowerCase();

/**
 * The most specific agreed rate for a policy: the insurer's own before any
 * insurer's, then the product's, then one kept for new policies or renewals.
 * A payout rate is the policy's associate's own.
 */
export function pickRate<R extends Rate>(kind: Kind, rates: R[], p: PolicyRow, nature: Nature): R | null {
  const insurer = lc(p.insurer), associate = lc(associateOf(p));
  const products = [p.policyType, POLICY_TYPE_LABEL[p.policyType], p.details?.product, p.planName].map(lc).filter(Boolean);
  const weight = (r: Rate) => (r.insurer ? 4 : 0) + (r.product ? 2 : 0) + (r.nature ? 1 : 0);
  return rates
    .filter((r) => r.kind === kind
      && (!r.insurer || insurer === lc(r.insurer) || insurer.includes(lc(r.insurer)))
      && (!r.product || products.includes(lc(r.product)))
      && (!r.nature || r.nature === nature)
      && (kind === "payin" || (!!associate && lc(r.party) === associate)))
    .sort((a, b) => weight(b) - weight(a))[0] ?? null;
}

/** `days` after an ISO day. */
export const addDays = (iso: string, days: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
