/**
 * "Is this someone we already have?" — asked before a client is added with the
 * same mobile, email or PAN as a client or an open lead (flag "insuranceLeads").
 * It warns and never refuses: a family often shares one mobile number.
 */

import { CLOSED_STAGES } from "@/lib/insurance/leads/core";

/** What POST /api/leads/check-duplicate answers. */
export type SameContact = {
  matches?: Array<{ name: string; stage: string | null; matchedOn: string[] }>;
  clients?: Array<{ name?: string; outsideBook?: boolean; matchedOn: string[] }>;
};

const WORD: Record<string, string> = { phone: "mobile", email: "email", pan: "PAN" };
const same = (on: string[]) => `same ${on.map((k) => WORD[k] ?? k).join(" and ")}`;

/** Only what is complete enough to compare; null when there is nothing to ask about. */
export function contactToCheck(c: { phone?: string; email?: string; pan?: string }): { phone?: string; email?: string; pan?: string } | null {
  const phone = c.phone?.replace(/[^0-9]/g, "").length ?? 0, email = c.email?.trim() ?? "", pan = c.pan?.trim() ?? "";
  const ask = { ...(phone >= 10 ? { phone: c.phone } : {}), ...(email.includes("@") ? { email } : {}), ...(pan ? { pan } : {}) };
  return Object.keys(ask).length ? ask : null;
}

/** Who has it, in one sentence; null when nobody does. A converted, lost or junk lead does not count. */
export function sameContactMessage(r: SameContact): string | null {
  const people = [
    ...(r.clients ?? []).map((c) => (c.outsideBook ? `another team member's client (${same(c.matchedOn)})` : `client ${c.name} (${same(c.matchedOn)})`)),
    ...(r.matches ?? []).filter((l) => !CLOSED_STAGES.includes(l.stage ?? "")).map((l) => `open lead ${l.name} (${same(l.matchedOn)})`),
  ];
  return people.length ? `Already in the CRM: ${people.join(", ")}.` : null;
}
