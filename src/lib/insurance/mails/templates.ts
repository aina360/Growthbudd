/**
 * The starting wording of the insurance mails. Pure data, listed with the other
 * starters (lib/templates/starters.ts): a firm gets its own copy the first time
 * a mail is switched on or its wording opened, and edits it under Templates.
 */

import type { StarterTemplate } from "@/lib/templates/starters";

const CLIENT = "Dear {{client_name}},";

const vars = (...keys: string[]): StarterTemplate["variables"] =>
  ["client_name", ...keys, "signed_by"].map((key) => ({ key, type: "string" as const, ...(key === "client_name" ? { fallback: "Customer" } : {}) }));

function mail(key: string, name: string, description: string, subject: string, paragraphs: string[], keys: string[], greeting = CLIENT): StarterTemplate {
  const html = [greeting, ...paragraphs, "Regards,<br>{{signed_by}}<br>{{tenant.displayName}}"].map((p) => `<p>${p}</p>`).join("");
  return {
    key, channel: "email", category: "transactional", name, description,
    body: { mode: "designer", subject, blocks: [{ id: `${key}_1`, type: "logo" }, { id: `${key}_2`, type: "text", html, align: "left" }],
      // The ARN is a mutual fund number, so it stays off.
      footer: { includeArn: false, includeAddress: true, includeUnsubscribe: greeting === CLIENT, about: "insurance" } },
    variables: vars(...keys),
  };
}

export const INSURANCE_MAIL_TEMPLATES: StarterTemplate[] = [
  mail("ins_quote_thanks", "Insurance: quote received, to the insurer", "Sent to an insurer when its quote is entered on an RFQ.",
    "Quote received: {{client_name}} ({{rfq_no}})", [
      "Thank you. We have received your quote of <b>{{premium}}</b> for {{client_name}} ({{product}}, {{rfq_no}}).",
      "We will write to you once the client decides.",
    ], ["insurer", "premium", "product", "rfq_no"], "Dear {{insurer}} team,"),
  mail("ins_quote_chosen", "Insurance: quote confirmed", "Sent to the client when their choice of quote is recorded.",
    "Confirmed: {{insurer}} for your {{product}}", [
      "Thank you for confirming <b>{{insurer}}</b> at <b>{{premium}}</b> for your {{product}}.",
      "We are asking the insurer for the proposal and will share the payment details with you.",
    ], ["insurer", "premium", "product"]),
  mail("ins_policy_issued", "Insurance: policy issued", "Sent when a new policy is entered with its number.",
    "Your policy {{policy_number}} is issued", [
      "{{insurer}} has issued your {{product}} policy.",
      "Policy no.: <b>{{policy_number}}</b><br>Plan: {{plan}}<br>Cover starts: {{starts_on}}",
      "Please read the policy once. If anything is not what you expected, or you need a copy, reply to this email.",
    ], ["policy_number", "insurer", "product", "plan", "starts_on"]),
  mail("ins_renewal_due", "Insurance: renewal due", "Sent 30 days before a general insurance policy expires.",
    "Your policy {{policy_number}} expires on {{expiry}}", [
      "Your {{product}} policy <b>{{policy_number}}</b> with {{insurer}} expires on <b>{{expiry}}</b>.",
      "Reply to this email and we will get the renewal terms for you. If the policy lapses you are not covered in between, and you may lose your no-claim bonus and waiting-period credit.",
    ], ["policy_number", "insurer", "product", "expiry"]),
  mail("ins_claim_registered", "Insurance: claim registered", "Sent when a new claim has its number.",
    "Your claim is registered: {{claim_number}}", [
      "We have registered your claim with {{insurer}}.",
      "Claim / intimation no.: <b>{{claim_number}}</b><br>Policy no.: {{policy_number}}<br>Reported on: {{reported_on}}",
      "We will follow it up with the insurer and tell you if any documents are needed. Please quote the claim number in all messages.",
    ], ["claim_number", "policy_number", "insurer", "reported_on"]),
  mail("ins_claim_papers", "Insurance: claim papers still needed", "Sent every 3 days, up to 5 times, while a claim has pending documents.",
    "Papers still needed for your claim {{claim_number}}", [
      "To take your claim <b>{{claim_number}}</b> with {{insurer}} forward, we still need:",
      "{{documents}}",
      "Please send them by replying to this email. If you have already sent them, thank you, and please ignore this reminder.",
    ], ["claim_number", "insurer", "documents"]),
  mail("ins_claim_settled", "Insurance: claim settled", "Sent when a claim is marked settled.",
    "Your claim {{claim_number}} is settled", [
      "{{insurer}} has settled your claim <b>{{claim_number}}</b>.",
      "Settled amount: <b>{{settled_amount}}</b><br>Settled on: {{settled_on}}",
      "If the amount does not reach your account within a few working days, or you have a question about it, please reply to this email.",
    ], ["claim_number", "insurer", "settled_amount", "settled_on"]),
  mail("ins_trip_start", "Insurance: before a trip", "Sent the day before a travel policy's trip starts.",
    "Have a safe trip: your travel policy {{policy_number}}", [
      "We wish you a good trip. Your travel policy with {{insurer}} covers you from <b>{{trip_start}}</b> to <b>{{trip_end}}</b>.",
      "Policy number: <b>{{policy_number}}</b>",
      "Before you leave, keep the policy on your phone and a printout in your hand luggage, and save the insurer's 24-hour helpline printed on it.",
      "If anything goes wrong, call the helpline first and then tell us.",
    ], ["policy_number", "insurer", "trip_start", "trip_end"]),
  mail("ins_trip_end", "Insurance: after a trip", "Sent the day after a single trip ends.",
    "Welcome back, {{client_name}}", [
      "We hope you had a good trip.",
      "If anything happened that you may claim for, such as a medical bill, lost baggage or a delayed flight, please tell us within <b>30 days of your return</b>. Your policy is {{policy_number}} with {{insurer}}.",
      "Travelling again? Reply with your dates and we will arrange the cover.",
    ], ["policy_number", "insurer"]),
];
