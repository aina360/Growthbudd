/**
 * Quotes from insurers: what each policy type asks for, the mail an insurer
 * gets, and the comparison the client gets. Pure, for the server and the card.
 */

import { GENERAL_POLICY_TYPES, LIFE_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";
import { askedSections, quoteTermsFor, type Answers, type Priority, type Rows, type RfqTable, type Schedules } from "./form";

export { cleanDetails, coversFor, fieldsFor } from "./form";

export const RFQ_FLAG = "insuranceRfq";
export const NATURES: Array<[RfqNature, string]> = [["new", "New"], ["renewal", "Renewal"], ["port", "Port / rollover"], ["endorsement", "Endorsement"]];
export type RfqNature = "new" | "renewal" | "port" | "endorsement";

export const typesFor = (journey: string | null): Array<[string, string]> => (journey === "ins_life" ? LIFE_POLICY_TYPES : GENERAL_POLICY_TYPES);
export const typeLabel = (t: string) => [...LIFE_POLICY_TYPES, ...GENERAL_POLICY_TYPES].find(([k]) => k === t)?.[1] ?? t;
/** The type a new request opens on, from the opportunity's product. */
export const startingType = (product: string) => (product === "life_insurance" ? "term" : product === "health_insurance" ? "health" : "motor");

export const DECLINE_REASONS = ["Age or model not accepted", "Location not covered", "Past claims", "Declined by underwriting", "Risk outside appetite", "Rate not competitive", "Documents not given", "No reply in time", "Other"];

export type QuoteStatus = "awaited" | "quoted" | "declined";
export type QuoteView = {
  id: string; insurer: string; email: string | null; status: QuoteStatus; askedAt: string | null; askedByMail: boolean; repliedAt: string | null;
  plan: string | null; sumInsured: number | null; netPremium: number | null; gst: number | null; premium: number | null;
  covers: string[]; notes: string | null; declineReason: string | null; recommended: boolean;
  /** IDV, own damage, room rent and the like (form.ts QUOTE_TERMS), and the insurer's own PDF. */
  terms?: Answers; document?: { id: string; name: string } | null;
  /** False: left out of what the client gets. */
  offered?: boolean;
};
export type RfqFile = { slot: string; documentId: string; name: string };
export type RfqView = {
  id: string; rfqNo: string; policyType: string; nature: RfqNature; sumInsured: number | null; details: Answers; covers: string[];
  schedules?: Schedules; priority?: Priority; internalNotes?: string | null; files?: RfqFile[]; listInsurers?: boolean; paymentLink?: string | null;
  notes: string | null; replyBy: string | null; sharedAt: string | null; quotes: QuoteView[];
  /** The comparison is due to the client; the quotes run out. */
  quoteDueOn?: string | null; validTill?: string | null;
  /** The policy this request renews. */
  renews?: { id: string; policyNumber: string | null; insurer: string; dueOn: string | null } | null;
  /** A quotation typed in without asking insurers; what is quoted; our note to the client. */
  direct?: boolean; plan?: string | null; clientNote?: string | null;
};

/** Quotes with a premium, cheapest first; not those left out of the quotation. */
export const received = <Q extends { status: string; premium: number | null; offered?: boolean }>(quotes: readonly Q[]): Q[] =>
  quotes.filter((q) => q.status === "quoted" && Number(q.premium) > 0 && q.offered !== false).sort((a, b) => Number(a.premium) - Number(b.premium));

export type RfqStage = "draft" | "sent" | "replies" | "shared";
export const STAGE_LABEL: Record<RfqStage, string> = { draft: "Draft", sent: "Sent", replies: "Quotes received", shared: "Sent to client" };
export function rfqStage(r: Pick<RfqView, "sharedAt" | "quotes">): RfqStage {
  if (r.sharedAt) return "shared";
  if (r.quotes.some((q) => q.status === "quoted")) return "replies";
  return r.quotes.some((q) => q.askedAt) ? "sent" : "draft";
}

/** The amounts of a quote: any two give the third; GST left blank stays unknown. */
export function premiumOf(q: { netPremium?: number | null; gst?: number | null; premium?: number | null }) {
  const net = q.netPremium && q.netPremium > 0 ? q.netPremium : null, gst = q.gst != null && q.gst >= 0 ? q.gst : null;
  const premium = q.premium && q.premium > 0 ? q.premium : net != null ? Math.round((net + (gst ?? 0)) * 100) / 100 : null;
  return { netPremium: net, gst: gst ?? (net != null && premium != null && premium > net ? Math.round((premium - net) * 100) / 100 : null), premium };
}

const inr = (n: number) => `Rs. ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

const shown = (v: string, kind?: string) => (kind === "date" && DATE.test(v) ? day(v) : kind === "money" && Number(v) > 0 ? inr(Number(v)) : v);
const rowLine = (t: RfqTable, r: Rows[number]) => t.columns.filter((c) => r[c.key]).map((c) => (c.kind === "money" ? shown(r[c.key], "money") : c.key === "age" ? `age ${r[c.key]}` : c.key === "count" ? `${r[c.key]} no.` : r[c.key])).join(", ");
type Asked = Pick<RfqView, "policyType" | "nature" | "sumInsured" | "details" | "covers" | "notes" | "schedules">;

/** The request as headed groups of label and value, in the order the form asks. */
export function requestGroups(r: Asked): Array<{ title: string; lines: Array<[string, string]> }> {
  const sections = askedSections(r.policyType, r.nature, r.details, r.schedules ?? {});
  return [
    { title: "Requirement", lines: [
      ["Policy", `${typeLabel(r.policyType)}, ${(NATURES.find(([k]) => k === r.nature)?.[1] ?? r.nature).toLowerCase()}`] as [string, string],
      ...(r.sumInsured ? [["Sum insured", inr(r.sumInsured)] as [string, string]] : []),
    ] },
    ...sections.map((s) => {
      const t = s.table, rows = (t && r.schedules?.[t.key]) || [];
      return { title: s.title, lines: [
        ...s.fields.filter((x) => r.details[x.key]).map((x): [string, string] => [x.label.replace(/ \(₹\)$/, ""), shown(r.details[x.key], x.kind)]),
        ...(t ? rows.map((row, i): [string, string] => [rows.length > 1 ? `${t.title} ${i + 1}` : t.title, rowLine(t, row)]) : []),
        ...(t && rows.length ? t.totals(rows) : []),
      ] };
    }),
    { title: "Covers and notes", lines: [
      ...(r.covers.length ? [["Covers wanted", r.covers.join(", ")] as [string, string]] : []),
      ...(r.notes ? [["Notes", r.notes] as [string, string]] : []),
    ] },
  ].filter((g) => g.lines.length > 0);
}

/** The request as label and value, in the order the form asks. */
export const requestLines = (r: Asked): Array<[string, string]> => requestGroups(r).flatMap((g) => g.lines);

export function insurerMail(v: { rfq: RfqView; client: string; firm: string; sender: string; files: string[] }): { subject: string; text: string } {
  const { rfq } = v;
  return {
    subject: `Request for quotation ${rfq.rfqNo}: ${typeLabel(rfq.policyType)}, ${v.client}`,
    text: [
      "Dear Sir/Madam,", "",
      `Please send your best quotation for ${v.client}${rfq.replyBy ? ` by ${day(rfq.replyBy)}` : ""}. Kindly give the net premium, GST and total, and the covers included.`, "",
      ...requestLines(rfq).map(([k, val]) => `${k}: ${val}`),
      ...(v.files.length ? ["", `Attached: ${v.files.join(", ")}`] : []),
      "", "Regards,", v.sender, v.firm,
    ].join("\n"),
  };
}

export function clientMail(v: { rfq: RfqView; client: string; firm: string; sender: string; originals?: number }): { subject: string; text: string } {
  const quotes = received(v.rfq.quotes), pick = quotes.find((q) => q.recommended);
  const label = typeLabel(v.rfq.policyType);
  return {
    subject: `Your ${label} insurance quotes`,
    text: [
      `Dear ${v.client},`, "",
      `We have received ${quotes.length} quote${quotes.length === 1 ? "" : "s"} for your ${label} insurance. The comparison is attached${v.originals ? `, with the ${v.originals === 1 ? "insurer's own quotation" : "insurers' own quotations"}` : ""}.`,
      ...(v.rfq.validTill ? [`These quotes are valid until ${day(v.rfq.validTill)}.`] : []),
      ...(pick ? ["", `We suggest ${pick.insurer}${pick.plan ? ` (${pick.plan})` : ""} at ${inr(Number(pick.premium))}.`] : []),
      ...(v.rfq.clientNote ? ["", v.rfq.clientNote] : []),
      "", "Please tell us which one you would like to take, or call us with any question.", "", "Regards,", v.sender, v.firm,
    ].join("\n"),
  };
}

/** The comparison as a table: one line per point, one column per insurer. */
export function comparison(r: RfqView): { columns: string[]; rows: string[][] } {
  const quotes = received(r.quotes);
  const line = (label: string, of: (q: QuoteView) => string | null) => [label, ...quotes.map((q) => of(q) || "-")];
  const covers = [...new Set([...r.covers, ...quotes.flatMap((q) => q.covers)])];
  const money = (n: number | null) => (n == null ? null : inr(n));
  const rows = [
    line("Plan", (q) => q.plan), line("Sum insured", (q) => money(q.sumInsured ?? r.sumInsured)),
    ...quoteTermsFor(r.policyType).map((t) => line(t.label.replace(/ \(₹\)$/, ""), (q) => (q.terms?.[t.key] ? shown(q.terms[t.key], t.kind) : null))),
    line("Net premium", (q) => money(q.netPremium)), line("GST", (q) => money(q.gst)), line("Total premium", (q) => money(q.premium)),
    ...covers.map((c) => line(c, (q) => (q.covers.includes(c) ? "Yes" : "No"))),
    line("Notes", (q) => q.notes),
  ].filter((row) => row.slice(1).some((v) => v !== "-"));
  return { columns: ["Insurer", ...quotes.map((q) => `${q.insurer}${q.recommended ? " (our suggestion)" : ""}`)], rows };
}
