/**
 * The starting wording of the insurance mails. Pure data, listed with the other
 * starters (lib/templates/starters.ts): a firm gets its own copy the first time
 * a mail is switched on or its wording opened, and edits it under Templates.
 */

import type { StarterTemplate } from "@/lib/templates/starters";

const vars = (...keys: string[]): StarterTemplate["variables"] =>
  ["client_name", ...keys, "signed_by"].map((key) => ({ key, type: "string" as const, ...(key === "client_name" ? { fallback: "Customer" } : {}) }));

function mail(key: string, name: string, description: string, subject: string, paragraphs: string[], keys: string[]): StarterTemplate {
  const html = ["Dear {{client_name}},", ...paragraphs, "Regards,<br>{{signed_by}}<br>{{tenant.displayName}}"].map((p) => `<p>${p}</p>`).join("");
  return {
    key, channel: "email", category: "transactional", name, description,
    body: { mode: "designer", subject, blocks: [{ id: `${key}_1`, type: "logo" }, { id: `${key}_2`, type: "text", html, align: "left" }],
      // The ARN is a mutual fund number, so it stays off.
      footer: { includeArn: false, includeAddress: true, includeUnsubscribe: true, about: "insurance" } },
    variables: vars(...keys),
  };
}

export const INSURANCE_MAIL_TEMPLATES: StarterTemplate[] = [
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
  mail("ins_claim_settled", "Insurance: claim settled", "Sent when a claim is marked settled.",
    "Your claim {{claim_number}} is settled", [
      "{{insurer}} has settled your claim <b>{{claim_number}}</b>.",
      "Settled amount: <b>{{settled_amount}}</b><br>Settled on: {{settled_on}}",
      "If the amount does not reach your account within a few working days, or you have a question about it, please reply to this email.",
    ], ["claim_number", "insurer", "settled_amount", "settled_on"]),
];
