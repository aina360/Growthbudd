/**
 * The words of every mail between an approved quote and the policy. Pure.
 * Mails to the client get the firm's own signature and notices from the mail
 * pipeline; mails to the insurer end with the sender and the firm here.
 */

import { formatMoney } from "@/lib/format";
import { typeLabel } from "../rfq/core";
import type { AnswerBlock } from "./form-check";
import { PAY_MODES, type Paid, type Process } from "./core";

export type MailTo = "client" | "insurer";
export type Mail = { to: MailTo; subject: string; text: string };
export type MailFacts = {
  client: string; firm: string; sender: string; insurer: string; policyType: string; plan: string | null;
  premium: number | null; sumInsured: number | null; covers: string[];
};

const dmy = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("-") : "");
const lines = (...x: Array<string | false | null | undefined>) => x.filter((l): l is string => typeof l === "string").join("\n");
const policyOf = (f: MailFacts) => `${typeLabel(f.policyType).toLowerCase()} insurance`;
const paidLines = (p: Paid) => lines(
  `Amount: ${formatMoney(p.amount)}`, `Paid on: ${dmy(p.on)}`, `Paid by: ${PAY_MODES.find(([k]) => k === p.mode)?.[1] ?? p.mode}`, p.ref ? `Reference: ${p.ref}` : null);

const toClient = (f: MailFacts, subject: string, ...body: Array<string | false | null | undefined>): Mail =>
  ({ to: "client", subject, text: [`Dear ${f.client},`, ...body.filter(Boolean)].join("\n\n") });
const toInsurer = (f: MailFacts, subject: string, ...body: Array<string | false | null | undefined>): Mail =>
  ({ to: "insurer", subject, text: ["Dear Sir / Madam,", ...body.filter(Boolean), `Regards,\n${f.sender}\n${f.firm}`].join("\n\n") });
const files = (names: string[]) => (names.length ? lines("Attached:", ...names.map((n) => `- ${n}`)) : null);

// ── To the insurer ───────────────────────────────────────────────────────

export const requestMail = (f: MailFacts, v: { ref: string; answers: AnswerBlock[]; files: string[]; note?: string }): Mail => toInsurer(
  f, `Proposal request: ${f.client}, ${typeLabel(f.policyType)} (${v.ref})`,
  `Our client ${f.client} has accepted your quote for ${policyOf(f)}. Please share the proposal for checking, and the payment link.`,
  lines(`Insurer: ${f.insurer}`, f.plan ? `Plan: ${f.plan}` : null, f.sumInsured ? `Sum insured: ${formatMoney(f.sumInsured)}` : null, f.premium ? `Premium: ${formatMoney(f.premium)}` : null, f.covers.length ? `Covers: ${f.covers.join(", ")}` : null),
  ...v.answers.map((b) => lines(b.title.toUpperCase(), ...b.lines.map(([k, a]) => `${k}: ${a}`))),
  files(v.files), v.note,
);
export const correctionMail = (f: MailFacts, v: { ref: string; version: number; note: string }): Mail => toInsurer(
  f, `Corrections to the proposal: ${f.client}, ${typeLabel(f.policyType)} (${v.ref})`,
  `Thank you for the proposal for ${f.client} (version ${v.version}). Please correct the following and send the new proposal:`, v.note,
);
export const paidMail = (f: MailFacts, v: { ref: string; paid: Paid; extra?: boolean }): Mail => toInsurer(
  f, `${v.extra ? "Extra premium paid" : "Payment done"}, please issue the policy: ${f.client} (${v.ref})`,
  `Our client ${f.client} has paid ${v.extra ? "the extra premium" : "the premium"} for ${policyOf(f)}.`,
  paidLines(v.paid), v.paid.files.length ? "The payment proof is attached." : null, "Please issue the policy and share the policy copy.",
);

// ── To the client ────────────────────────────────────────────────────────

const LINK_TILL = (till: string) => `The link works until ${dmy(till)}.`;
export const formMail = (f: MailFacts, v: { url: string; till: string; minutes: number; needs: string[]; again?: boolean }): Mail => toClient(
  f, v.again ? `Reminder: your ${policyOf(f)} form` : `Next step for your ${policyOf(f)}: a short form`,
  v.again ? `We are waiting for your form to go ahead with your ${policyOf(f)} from ${f.insurer}.` : `Thank you for choosing ${f.insurer} for your ${policyOf(f)}. Please fill in this form and upload your documents:`,
  v.url, `It takes about ${v.minutes} minutes and works on your phone. ${LINK_TILL(v.till)}`,
  v.needs.length ? lines("Please keep ready:", ...v.needs.map((n) => `- ${n}`)) : null,
);
export const formReceivedMail = (f: MailFacts): Mail => toClient(
  f, `We have received your ${policyOf(f)} form`,
  `Thank you. We have your details and documents, and will send them to ${f.insurer} for the proposal.`, "If something changes, please reply to this mail.",
);
export const checkMail = (f: MailFacts, v: { url: string; till: string; version: number }): Mail => toClient(
  f, v.version > 1 ? `Please check your corrected proposal: ${typeLabel(f.policyType)}` : `Please check your proposal: ${typeLabel(f.policyType)}`,
  `${f.insurer} has ${v.version > 1 ? "corrected" : "prepared"} the proposal for your ${policyOf(f)}. It is attached.`,
  "Please check your name, date of birth, address, nominee and cover. Then confirm it, or tell us what to correct, here:", v.url, LINK_TILL(v.till),
);
export const linkMail = (f: MailFacts, v: { url: string; dueOn: string; extra?: number | null }): Mail => (v.extra ? toClient(
  f, `Extra premium for your ${policyOf(f)}`, `Thank you for accepting ${f.insurer}'s terms. An extra premium of ${formatMoney(v.extra)} is to be paid before the policy is issued.`,
  v.url ? lines("Please pay it here:", v.url) : `${f.insurer} sends you the payment link by SMS or email.`,
  v.dueOn ? `Please pay by ${dmy(v.dueOn)}.` : null, "After paying, please reply to this mail with a screenshot of the payment.",
) : toClient(
  f, `Payment for your ${policyOf(f)}`,
  v.url
    ? lines(`Please pay ${f.premium ? `${formatMoney(f.premium)} ` : ""}for your ${policyOf(f)} from ${f.insurer} here:`, v.url)
    : `${f.insurer} has sent you the payment link for your ${policyOf(f)} by SMS or email. Please check the name, cover and premium, and pay from that link${f.premium ? ` (${formatMoney(f.premium)})` : ""}.`,
  v.dueOn ? `Please pay by ${dmy(v.dueOn)}.` : null,
  "After paying, please reply to this mail with a screenshot of the payment. Cover starts only once the insurer has the payment and issues the policy.",
));
export const thanksMail = (f: MailFacts, v: { paid: Paid; extra?: boolean }): Mail => toClient(
  f, `Payment received: ${typeLabel(f.policyType)}`,
  `Thank you. We have noted your payment${v.extra ? " of the extra premium" : ""} for your ${policyOf(f)} from ${f.insurer}.`, paidLines(v.paid),
  "We will send you the policy as soon as the insurer issues it.",
);
export const medicalMail = (f: MailFacts, v: { on: string; note: string }): Mail => toClient(
  f, `Medical check for your ${policyOf(f)}`,
  `${f.insurer} needs a medical check for your ${policyOf(f)}${v.on ? `, fixed for ${dmy(v.on)}` : ""}. Please keep a photo ID and any recent medical reports ready.`, v.note,
);
export const queryMail = (f: MailFacts, v: { note: string }): Mail => toClient(
  f, `${f.insurer} needs a little more for your ${policyOf(f)}`, `${f.insurer} is reviewing your proposal and has asked for:`, v.note, "Please reply to this mail with it, and we will pass it on.",
);
export const termsMail = (f: MailFacts, v: { note: string; extra: number | null }): Mail => toClient(
  f, `The insurer's terms for your ${policyOf(f)}`, `${f.insurer} has accepted your proposal with these terms:`,
  lines(v.note || null, v.extra ? `Extra premium: ${formatMoney(v.extra)}` : null), "Please reply to this mail to accept them. The policy is issued only after you accept.",
);
export const postponedMail = (f: MailFacts, v: { note: string; again: string }): Mail => toClient(
  f, `Your ${policyOf(f)} proposal is postponed`,
  `${f.insurer} has postponed your proposal. This is not a refusal${v.again ? `: it can be submitted again on ${dmy(v.again)}` : ""}.`, v.note, "If you would like cover from another insurer in the meantime, please reply to this mail.",
);
export const refundMail = (f: MailFacts, v: Process["refunds"][number]): Mail => toClient(
  f, `Premium refund: ${typeLabel(f.policyType)}`,
  `${v.insurer} ${v.postponed ? "has postponed" : "could not accept"} your proposal for ${policyOf(f)}, and has refunded your premium.`,
  lines(`Amount: ${formatMoney(v.amount)}`, `Refunded on: ${dmy(v.on)}`, v.ref ? `Reference: ${v.ref}` : null), "Your bank may take a few working days to show it.",
);

const CLAIM_STEPS: Array<[RegExp, string[]]> = [
  [/^(health|group_health|critical_illness)$/, ["Tell us or the insurer before a planned stay in hospital, or within 24 hours of an emergency.", "At a network hospital, show the policy or health card at the insurance desk for cashless treatment.", "At any other hospital, keep every bill, report and the discharge summary."]],
  [/^motor$/, ["Take photos of the damage and the place.", "Tell us before the vehicle is moved or repaired.", "File an FIR for a theft, an injury or damage to someone else."]],
  [/^travel$/, ["Call the insurer's helpline from where you are, before you spend if you can.", "Keep every bill, report and boarding pass."]],
  [/^(term|endowment|money_back|ulip|life_other)$/, ["Please tell your nominee about this policy and where it is kept.", "They can call us, and we will help with the papers."]],
  [/./, ["Tell us as soon as something happens, before anything is repaired or moved.", "Take photos and keep every bill."]],
];
export const policyMail = (f: MailFacts, v: { no: string; from: string; to: string }): Mail => toClient(
  f, `Your policy ${v.no} is issued`, `Your ${policyOf(f)} policy is issued and attached.`,
  lines(`Policy number: ${v.no}`, `Insurer: ${f.insurer}`, f.plan ? `Plan: ${f.plan}` : null, f.sumInsured ? `Sum insured: ${formatMoney(f.sumInsured)}` : null, f.premium ? `Premium: ${formatMoney(f.premium)}` : null, v.from ? `From: ${dmy(v.from)}` : null, v.to ? `To: ${dmy(v.to)}` : null),
  f.covers.length ? lines("It also covers:", ...f.covers.map((c) => `- ${c}`)) : null,
  lines("If you need to claim:", ...CLAIM_STEPS.find(([re]) => re.test(f.policyType))![1].map((s, i) => `${i + 1}. ${s}`)),
  "Please read the policy once. If anything is not what you expected, tell us now.",
);
