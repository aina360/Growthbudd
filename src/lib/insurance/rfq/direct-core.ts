/**
 * A direct quotation: the insurers' premiums typed in with no request sent to
 * them. What the form sends, checked. Pure, for the form and the server.
 */

import { z } from "zod";

/** The category (form.ts RFQ_CATEGORIES) of a lead's insurance product (leads/core.ts LEAD_PRODUCTS). */
const OF_LEAD: Record<string, string> = {
  Health: "health", "Super Top Up": "health", SISO: "life_other", "Critical Illness": "critical_illness", "Life / Term": "term", ULIP: "ulip", "Personal Accident": "personal_accident", Travel: "travel",
  Motor: "motor", "Group Health Insurance": "group_health", "Group Term Life": "group_term", "Group Personal Accident": "group_personal_accident", "Workmen Compensation": "workmen_comp", "Fire & Property": "fire",
  "Marine Cargo": "marine", Engineering: "engineering", Liability: "liability", Householder: "home", Other: "general_other",
};
export const categoryOfLead = (product: string | null | undefined): string | null => OF_LEAD[product ?? ""] ?? null;

export const VALID_DAYS = 7;
export const MAX_OPTIONS = 10;

const money = z.coerce.number().nonnegative().max(1e13).nullish();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const line = (max: number) => z.string().trim().max(max);
const mobile = z.union([z.literal(""), line(20).regex(/^[+0-9 ()-]{8,20}$/)]).nullish();
const email = z.union([z.literal(""), line(200).email()]).nullish();

const Option = z.object({
  insurer: line(200).min(1), plan: line(300).nullish(), premium: z.coerce.number().positive().max(1e13), sumInsured: money,
  terms: z.record(z.string().max(40), z.string().max(200)).default({}), covers: z.array(line(80)).max(60).default([]), notes: line(2000).nullish(), recommended: z.boolean().default(false),
});
export const DirectSave = z.object({
  policyType: line(40), line: line(80).nullish(), nature: z.enum(["new", "renewal", "port"]), plan: line(200).nullish(), sumInsured: money, idv: money,
  validTill: day, clientNote: line(2000).nullish(), renewalOf: z.string().uuid().nullish(), options: z.array(Option).min(1).max(MAX_OPTIONS),
});
export const DirectCreate = DirectSave.extend({
  /** A client, an open insurance lead, or someone new. The mobile and email of a client or lead fill what is blank. */
  client: z.union([
    z.object({ id: z.string().uuid(), mobile, email }), z.object({ leadId: z.string().uuid(), mobile, email }),
    z.object({ name: line(200).min(2), mobile: line(20).regex(/^[+0-9 ()-]{8,20}$/), email }),
  ]),
  ownerId: z.string().uuid().nullish(),
});
export type DirectInput = z.infer<typeof DirectSave>;
export type DirectCreateInput = z.infer<typeof DirectCreate>;

/** Which of an RFQ's quotes go to the client. */
export const OfferSave = z.object({ opportunityId: z.string().uuid(), quoteIds: z.array(z.string().uuid()).min(1).max(20), recommendedId: z.string().uuid().nullish(), validTill: day, clientNote: line(2000).nullish() });
export type OfferInput = z.infer<typeof OfferSave>;

export function directInputError(issues: z.ZodIssue[]): string {
  const at = (k: string) => issues.some((i) => i.path.includes(k));
  if (at("client")) return "Check the client's name, mobile and email.";
  if (at("options")) return "Enter at least one insurer with a premium.";
  return "Invalid request";
}

/** The one suggested to the client: the ticked one, else the lowest premium. */
export function suggested<O extends { premium: number; recommended?: boolean }>(options: readonly O[]): O {
  return options.find((o) => o.recommended) ?? options.reduce((a, b) => (b.premium < a.premium ? b : a));
}
/** An insurer listed twice: the client's choice and the policy follow the insurer's name. */
export function repeated(options: ReadonlyArray<{ insurer: string }>): string | null {
  const names = options.map((o) => o.insurer.trim().toLowerCase());
  const i = names.findIndex((n, k) => names.indexOf(n) !== k);
  return i < 0 ? null : options[i].insurer.trim();
}
