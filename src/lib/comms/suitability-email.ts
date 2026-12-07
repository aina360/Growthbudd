/**
 * The suitability note for an investment the CRM holds no value for yet — a new
 * client, or a transaction the registrar's file has not brought in. The person
 * sending it types the schemes, says how they sit with the client's risk profile
 * and why they were recommended; nothing about the portfolio is worked out or
 * guessed, so the email states no equity share.
 *
 * Pure: the popup, the route in /api/investors/[id]/suitability-email and the
 * tests share it.
 */

import { z } from "zod";
import { emailDate } from "@/lib/comms/record-email";

/** The designer starter that carries these values. */
export const MANUAL_SUITABILITY_TEMPLATE = "suitability_new_investment";

/** The merge field without which the note says nothing; dispatch() refuses a send lacking it. */
export const SCHEMES_FIELD = "investment.schemes";

export const MAX_SCHEMES = 10;

export const INVESTMENT_TYPES = ["sip", "lumpsum", "stp", "switch"] as const;
export type InvestmentType = (typeof INVESTMENT_TYPES)[number];
export const INVESTMENT_TYPE_LABEL: Record<InvestmentType, string> = { sip: "SIP", lumpsum: "Lumpsum", stp: "STP", switch: "Switch" };

export const FIT_CHOICES = ["within", "above"] as const;
export type Fit = (typeof FIT_CHOICES)[number];
export const FIT_LABEL: Record<Fit, string> = {
  within: "Within their risk profile",
  above: "Carries more risk than their profile",
};
const FIT_SENTENCE: Record<Fit, string> = {
  within: "In our assessment, the risk this investment carries is within what your profile allows.",
  above: "This investment carries more risk than your profile would normally suggest. We would rather tell you plainly than leave it unsaid.",
};

export const SuitabilityDetails = z.object({
  schemes: z
    .array(
      z.object({
        name: z.string().trim().min(2, "Enter the scheme name.").max(200),
        type: z.enum(INVESTMENT_TYPES),
        amount: z.coerce.number().positive("Enter the amount.").max(1_000_000_000_000),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().or(z.literal("")),
      })
    )
    .min(1, "Add at least one scheme.")
    .max(MAX_SCHEMES),
  fit: z.enum(FIT_CHOICES, { errorMap: () => ({ message: "Say how it sits with their risk profile." }) }),
  reason: z.string().trim().min(10, "Say why it was recommended.").max(2000),
});
export type SuitabilityDetails = z.infer<typeof SuitabilityDetails>;

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const AMOUNT_WORDS: Record<InvestmentType, (amount: string) => string> = {
  sip: (a) => `SIP of ${a} per instalment`,
  lumpsum: (a) => `Lumpsum of ${a}`,
  stp: (a) => `STP of ${a} per transfer`,
  switch: (a) => `Switch of ${a}`,
};

/** One plain-text line per scheme: merge values are HTML-escaped, and line breaks are kept. */
export function schemeLine(s: SuitabilityDetails["schemes"][number]): string {
  const parts = [s.name.trim(), AMOUNT_WORDS[s.type](rupees(s.amount))];
  if (s.date) parts.push(`dated ${emailDate(s.date)}`);
  return parts.join(" · ");
}

export function suitabilityEmailVariables(d: SuitabilityDetails): Record<string, string> {
  return {
    [SCHEMES_FIELD]: d.schemes.map(schemeLine).join("\n"),
    "investment.fit": FIT_SENTENCE[d.fit],
    "investment.reason": d.reason.trim(),
  };
}

/** How the template picker should treat a template, read from its body. */
export type SuitabilityTemplateKind = "manual" | "quotes_exposure" | null;
export function suitabilityTemplateKind(body: unknown): SuitabilityTemplateKind {
  const s = JSON.stringify(body ?? {});
  if (s.includes(SCHEMES_FIELD)) return "manual";
  if (s.includes("suitability.equity_pct")) return "quotes_exposure";
  return null;
}
