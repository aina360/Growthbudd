/** What the RFQ form sends, checked. Shared by the create and the edit routes. */

import { z } from "zod";

const money = z.coerce.number().nonnegative().max(1e13).nullish();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();
const line = (max: number) => z.string().trim().max(max);
export const splitEmails = (v: string) => v.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
const one = z.string().email();
/** One desk, several addresses: the first is written to, the others are copied. */
const emails = line(500).refine((v) => splitEmails(v).every((x) => one.safeParse(x).success), "email");

export const RfqSave = z.object({
  policyType: line(40), nature: z.enum(["new", "renewal", "port", "endorsement"]), sumInsured: money,
  details: z.record(z.string().max(40), z.string().max(2000)).default({}),
  schedules: z.record(z.string().max(40), z.array(z.record(z.string().max(40), z.string().max(200))).max(300)).optional(),
  covers: z.array(line(80)).max(40).default([]), notes: line(4000).nullish(), internalNotes: line(4000).nullish(),
  priority: z.enum(["high", "medium", "low"]).optional(), listInsurers: z.boolean().optional(),
  paymentLink: z.union([z.literal(""), line(500).regex(/^https?:\/\//i)]).nullish(),
  replyBy: isoDay, quoteDueOn: isoDay, validTill: isoDay, renewalOf: z.string().uuid().nullish(),
  insurers: z.array(z.object({ insurer: line(200), email: emails.nullish() })).max(20),
});

export const RfqCreate = RfqSave.extend({
  client: z.union([
    z.object({ id: z.string().uuid() }),
    z.object({ name: line(200).min(2), mobile: line(20).regex(/^[+0-9 ()-]{8,20}$/), email: z.union([z.literal(""), line(200).email()]).nullish() }),
  ]),
  ownerId: z.string().uuid().nullish(),
});

export function rfqInputError(issues: z.ZodIssue[]): string {
  const at = (k: string) => issues.some((i) => i.path.includes(k));
  if (at("client")) return "Check the client's name, mobile and email.";
  if (at("email")) return "Check the insurer's email.";
  if (at("paymentLink")) return "The payment link must start with https://";
  return "Invalid request";
}
