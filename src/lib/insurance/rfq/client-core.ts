/** What an RFQ needs before insurers are mailed, and the WhatsApp messages the team sends the client. Pure. */

import { received, typeLabel, type RfqView } from "./core";
import { papersFor } from "./form";

/** Insurers do not price these without their first paper. */
const PAPER_NEEDED = new Set(["group_personal_accident", "group_health", "health", "fire", "home", "marine", "general_other:Engineering", "general_other:Liability", "life_other:Group Term Life"]);

/** What stops the mail to insurers, in words; null when it can go. */
export function missingToSend(r: Pick<RfqView, "policyType" | "details" | "files" | "schedules">): string | null {
  const t = r.policyType;
  if (t === "travel" && (!r.details.depart_date || !(r.schedules?.travellers ?? []).some((x) => Number(x.age) > 0))) return "Add the departure date and each traveller's age first.";
  const needed = PAPER_NEEDED.has(t) || PAPER_NEEDED.has(`${t}:${r.details.line ?? ""}`);
  return needed && !r.files?.some((f) => f.slot === "rc") ? `Attach this first: ${papersFor(t)[0].label}.` : null;
}

export type Chosen = { insurer: string; premium: number | null } | null;
const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

/** Ready messages for the client's WhatsApp, only those that make sense now. Sent from the person's own WhatsApp. */
export function whatsappMessages(rfq: RfqView, client: string, chosen: Chosen): Array<{ label: string; text: string }> {
  const label = `${typeLabel(rfq.policyType)} ${rfq.nature === "new" ? "insurance" : "insurance renewal"}`, dear = `Dear ${client},`;
  const quotes = received(rfq.quotes), pick = quotes.find((q) => q.recommended);
  const out: Array<{ label: string; text: string }> = [];
  if (chosen) out.push({ label: "Confirm the chosen quote", text: `${dear} thank you for choosing ${chosen.insurer}${chosen.premium ? ` at ${rs(chosen.premium)}` : ""} for your ${label}. We will share the payment link shortly.` });
  if (chosen && rfq.paymentLink) out.push({ label: "Send the payment link", text: `${dear} please complete the payment for your ${label} here: ${rfq.paymentLink}` });
  if (!chosen && quotes.length) {
    out.push({ label: "Quotes are ready", text: [
      `${dear} these are the quotes for your ${label}:`, ...quotes.map((q) => `${q.insurer}${q.plan ? ` (${q.plan})` : ""}: ${rs(Number(q.premium))}`),
      ...(pick ? [`We suggest ${pick.insurer}.`] : []), ...(rfq.validTill ? [`Valid until ${rfq.validTill.split("-").reverse().join("-")}.`] : []),
      ...(rfq.sharedAt ? ["The full comparison is in your email."] : []), "Please tell us which one you would like to take.",
    ].join("\n") });
    if (rfq.sharedAt) out.push({ label: "Follow up", text: `${dear} following up on the quotes for your ${label}. Please tell us which one you would like to take.` });
  }
  if (!chosen && !rfq.direct && !quotes.length) out.push({ label: "Ask for documents", text: `${dear} to get you the best quotes for your ${label}, please share your ${papersFor(rfq.policyType)[0].label}${rfq.nature === "new" ? "" : " and your previous policy"}.` });
  return out;
}

/** The number as WhatsApp wants it: with the country code, digits only. */
export function whatsappNumber(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/[^0-9]/g, "").replace(/^0+/, "");
  return d.length < 10 ? null : d.length === 10 ? `91${d}` : d;
}
