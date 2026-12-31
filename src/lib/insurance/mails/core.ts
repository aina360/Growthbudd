/**
 * Insurance mails and alerts: the list of what the CRM sends by itself, pure,
 * for the settings page, its API and the scanner (scan.ts).
 *
 * Built for We Care (2026-12-31) from the "Email map" of their old insurance
 * CRM. A mail goes only while its switch is on, and only for what happened
 * after it was turned on, so switching one on never mails old records.
 */

export const MAILS_FLAG = "insuranceMails";
export const MAILS_PATH = "/dashboard/settings/insurance-mails";

export const RENEWAL_LEAD_DAYS = 30;
export const CLAIM_MARKS = [30, 60, 90] as const;
/** A policy typed in long after it began is a record being filled, not news to the client. */
export const ISSUED_WITHIN_DAYS = 45;
/** Papers a claim still needs: a reminder every so many days, so many times. */
export const PAPERS_EVERY_DAYS = 3;
export const PAPERS_TIMES = 5;
/** A record saved a moment ago may still be corrected: its mail waits this long. */
export const SETTLE_MINUTES = 10;

export type MailItem = {
  key: string;
  label: string;
  /** "mail" goes to the client, or the insurer where `to` says so; "bell" is an alert inside the CRM. */
  kind: "mail" | "bell";
  to?: "insurer";
  when: string;
};
export type MailGroup = { title: string; items: MailItem[] };

export const MAIL_GROUPS: MailGroup[] = [
  { title: "Policies", items: [
    { key: "ins_policy_issued", label: "Policy issued", kind: "mail", when: "A new policy is entered with its number" },
  ] },
  { title: "Quotations", items: [
    { key: "ins_quote_thanks", label: "Quote received, with thanks", kind: "mail", to: "insurer", when: "An insurer's quote is entered on an RFQ" },
    { key: "ins_quote_chosen", label: "Quote confirmed", kind: "mail", when: "The client's choice is recorded" },
  ] },
  { title: "Renewals", items: [
    { key: "ins_renewal_due", label: "Renewal due", kind: "mail", when: `${RENEWAL_LEAD_DAYS} days before the policy expires` },
    { key: "bell_renewal_week", label: "Renewal in 7 days", kind: "bell", when: "7 days before the policy expires" },
    { key: "bell_renewal_overdue", label: "Renewal overdue", kind: "bell", when: "The day after the policy expires" },
  ] },
  { title: "Claims", items: [
    { key: "ins_claim_registered", label: "Claim registered", kind: "mail", when: "A new claim has its claim or intimation number" },
    { key: "ins_claim_papers", label: "Papers still needed", kind: "mail", when: `Every ${PAPERS_EVERY_DAYS} days while a claim has pending documents, up to ${PAPERS_TIMES} times` },
    { key: "ins_claim_settled", label: "Claim settled", kind: "mail", when: "The claim is marked settled" },
    { key: "bell_claim_open", label: "Claim still open", kind: "bell", when: `A claim is open for ${CLAIM_MARKS.join(", ").replace(/, (\d+)$/, " and $1")} days` },
  ] },
  { title: "Travel", items: [
    { key: "ins_trip_start", label: "Before a trip", kind: "mail", when: "The day before the trip starts" },
    { key: "ins_trip_end", label: "After a trip", kind: "mail", when: "The day after a single trip ends" },
  ] },
];
export const MAIL_ITEMS: MailItem[] = MAIL_GROUPS.flatMap((g) => g.items);
export const mailItem = (key: string): MailItem | undefined => MAIL_ITEMS.find((m) => m.key === key);

/**
 * The other insurance mails: written on their own screens, when someone there
 * presses a button. Listed on the settings page so every mail is in one place.
 */
export const SCREEN_MAILS: Array<{ title: string; items: Array<{ label: string; to: "client" | "insurer"; when: string }> }> = [
  { title: "Quotation", items: [
    { label: "Request for quotes", to: "insurer", when: "Send to insurers, on the RFQ" },
    { label: "Quote comparison", to: "client", when: "Share with the client, on the RFQ" },
  ] },
  { title: "Proposal", items: [
    { label: "Details form", to: "client", when: "A quote is chosen" },
    { label: "Form received", to: "client", when: "The client sends the form" },
    { label: "Proposal request", to: "insurer", when: "The form is in" },
    { label: "Proposal to check", to: "client", when: "The insurer's proposal is in" },
    { label: "Correction needed", to: "insurer", when: "The proposal has a mistake" },
  ] },
  { title: "Payment and medical", items: [
    { label: "Payment link", to: "client", when: "The insurer gives the link" },
    { label: "Payment done", to: "insurer", when: "The payment is recorded" },
    { label: "Payment received", to: "client", when: "The payment is recorded" },
    { label: "Medical check", to: "client", when: "A medical is fixed" },
    { label: "Query, new terms, postponed or refund", to: "client", when: "The insurer's answer is recorded" },
  ] },
  { title: "Policy", items: [
    { label: "Policy issued, with how to claim", to: "client", when: "The policy is delivered" },
  ] },
  { title: "Claim", items: [
    { label: "Claim intimation", to: "insurer", when: "Intimate the insurer, on the claim" },
    { label: "Claim form", to: "client", when: "Send claim form, on the claim" },
    { label: "Insurer's query", to: "client", when: "Tell the client, on the claim" },
  ] },
];

/** The papers named on a claim, one by one. A comma inside brackets does not split. */
export const papersOf = (text: string): string[] => text.split(/\r?\n|;|,(?![^(]*\))/).map((x) => x.trim()).filter(Boolean);

export type TripFacts = { start: string; end: string; type: string; typed: boolean };
const yearly = (t: TripFacts) => /annual|multi/i.test(t.type);
const nights = (t: TripFacts) => Math.round((Date.parse(t.end) - Date.parse(t.start)) / 864e5);
/** A yearly policy starts on its own date, not on a trip's. With no kind given, one of six months or less is a trip. */
export const startsTrip = (t: TripFacts): boolean =>
  !!t.start && (t.typed || (!yearly(t) && (/student|single/i.test(t.type) || (!!t.end && nights(t) <= 183))));
/** Back from one trip: not a yearly policy's end, nor a student's year abroad. */
export const endsTrip = (t: TripFacts): boolean => !!t.end && !yearly(t) && !/student/i.test(t.type) && startsTrip(t);

/** Mails to clients go between 9 AM and 8 PM, India time. */
export function mailHours(now: Date = new Date()): boolean {
  const hour = new Date(now.getTime() + 5.5 * 3600_000).getUTCHours();
  return hour >= 9 && hour < 20;
}

/** The mark a claim open this many days has reached: 30, 60 or 90. */
export const claimMark = (days: number): number | null => [...CLAIM_MARKS].reverse().find((m) => days >= m) ?? null;

const NOT_SENT: Record<string, string> = {
  skipped_consent: "the client has opted out of email", skipped_compliance: "the compliance check stopped it", template_not_approved: "its wording is not approved",
  render_error: "its wording has an error",
};
/** Why a mail did not go, in words. */
export const notSentReason = (reason: string | null): string | null =>
  !reason ? null : NOT_SENT[reason] ?? (reason.startsWith("Failed query") ? "it could not be recorded" : reason);

export type MailSettings = { personalSender: string | null; commercialSender: string | null; copyTo: string | null };
/** Whose mailbox a mail leaves from: the line's own sender, else the person looking after the record. */
export const senderFor = (line: string, ownerId: string | null, s: MailSettings): string | null =>
  (line === "personal" ? s.personalSender : line === "commercial" ? s.commercialSender : null) ?? ownerId;
