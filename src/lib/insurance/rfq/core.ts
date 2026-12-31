/**
 * Quotes from insurers: what each policy type asks for, the mail an insurer
 * gets, and the comparison the client gets. Pure, for the server and the card.
 */

import { GENERAL_POLICY_TYPES, LIFE_POLICY_TYPES } from "@/lib/opportunities/insurance-journey-data";

export const RFQ_FLAG = "insuranceRfq";
export const NATURES: Array<[RfqNature, string]> = [["new", "New"], ["renewal", "Renewal"], ["port", "Port / rollover"]];
export type RfqNature = "new" | "renewal" | "port";

export type RfqField = { key: string; label: string; options?: string[]; long?: boolean };
const f = (key: string, label: string, options?: string[]): RfqField => ({ key, label, options });
const long = (key: string, label: string): RfqField => ({ key, label, long: true });

const CLAIMS = long("claims", "Claims in the last 3 years");
const MEMBERS = long("members", "Members with age");
const PREVIOUS = f("previous", "Current insurer and expiry");

/** What an insurer needs to quote each policy type, as the WCA CRM asked it. */
const FIELDS: Record<string, RfqField[]> = {
  health: [f("plan_type", "Individual / floater", ["Individual", "Family floater"]), MEMBERS, f("city", "City"), long("conditions", "Pre-existing conditions"), PREVIOUS],
  critical_illness: [MEMBERS, f("occupation", "Occupation"), long("conditions", "Pre-existing conditions")],
  personal_accident: [MEMBERS, f("occupation", "Occupation"), f("income", "Yearly income")],
  motor: [
    f("cover_type", "Cover", ["Comprehensive", "Own damage only", "Third party only", "Bundled (1+3)", "Bundled (1+5)"]),
    f("vehicle_class", "Vehicle", ["Private car", "Two wheeler", "Goods carrying", "Passenger carrying", "Miscellaneous"]),
    f("reg_no", "Registration no."), f("make_model", "Make, model and variant"), f("year", "Year of manufacture"),
    f("fuel", "Fuel", ["Petrol", "Diesel", "CNG", "LPG", "Electric"]), f("idv", "IDV wanted"), f("ncb", "NCB", ["0%", "20%", "25%", "35%", "45%", "50%"]), PREVIOUS, CLAIMS,
  ],
  travel: [
    f("trip", "Trip", ["Single trip", "Annual multi-trip", "Student"]),
    f("region", "Going to", ["Asia (excl. Japan)", "Schengen / Europe", "Worldwide excl. USA & Canada", "Worldwide incl. USA & Canada", "India"]),
    f("dates", "Travel dates"), long("members", "Travellers with age"), long("conditions", "Pre-existing conditions"),
  ],
  home: [f("property", "Property", ["Owned", "Rented", "Under construction"]), long("address", "Address"), f("area", "Area and year built"), long("values", "Value of building and contents")],
  fire: [
    f("occupancy", "Occupancy", ["Dwelling", "Shop / retail", "Office", "Factory", "Warehouse / godown", "Hotel / restaurant", "Hospital / school"]),
    f("construction", "Construction", ["Pucca (RCC)", "Semi-pucca", "Kutcha"]), long("address", "Risk address"),
    long("values", "Value of building, plant, stock and others"), PREVIOUS, CLAIMS,
  ],
  burglary: [long("address", "Risk address"), long("values", "Value of stock, contents and cash"), f("security", "Security arrangements"), CLAIMS],
  marine: [
    f("cover_type", "Policy", ["Single transit", "Open policy", "Sales turnover policy"]), f("mode", "Transit by", ["Road", "Rail", "Sea", "Air", "Multimodal", "Courier / post"]),
    f("basis", "Cover", ["ICC (A) all risks", "ICC (B)", "ICC (C) basic", "Inland transit, basic", "Inland transit, all risks"]),
    f("goods", "Goods and packing"), f("route", "From and to"), f("turnover", "Yearly turnover / limit per transit"), CLAIMS,
  ],
  workmen_comp: [
    f("trade", "Business / work done"), long("workers", "Workers by category, with monthly wages"), long("address", "Work locations"),
    f("tenure", "Policy period"), f("medical", "Medical extension per person"), PREVIOUS, CLAIMS,
  ],
  group_personal_accident: [f("trade", "Business"), long("workers", "Members by category"), f("basis", "Sum insured basis", ["Flat", "24 x monthly salary", "60 x monthly salary", "Graded"]), PREVIOUS, CLAIMS],
  group_health: [
    f("trade", "Business"), f("employees", "Employees"), f("lives", "Total lives"),
    f("family", "Family covered", ["Employee only", "Employee + spouse", "Employee + spouse + 2 children", "Employee + spouse + children + parents"]),
    long("members", "Ages (or attach the list)"), PREVIOUS, CLAIMS,
  ],
  general_other: [long("requirement", "What is to be covered"), PREVIOUS, CLAIMS],
};
const LIFE_FIELDS: RfqField[] = [
  f("dob", "Date of birth"), f("smoker", "Tobacco use", ["No", "Yes"]), f("occupation", "Occupation"), f("income", "Yearly income"),
  f("term", "Policy term"), f("pay_term", "Premium paying term"), long("conditions", "Medical history"),
];
const COVERS: Record<string, string[]> = {
  health: ["Maternity", "OPD", "No room rent limit", "Restoration", "Pre-existing waiver", "Consumables", "Hospital cash", "Health check-up"],
  motor: ["Zero depreciation", "Engine protection", "Roadside assistance", "Return to invoice", "NCB protection", "Consumables", "Key replacement", "Tyre protection", "PA owner-driver", "Passenger cover"],
  travel: ["Trip cancellation", "Baggage loss", "Passport loss", "Flight delay", "Personal liability", "Pre-existing disease", "Adventure sports"],
  home: ["Burglary", "Jewellery all-risk", "Electronic equipment", "Public liability", "Terrorism", "Earthquake"],
  fire: ["STFI", "Earthquake", "Terrorism", "Burglary", "Business interruption", "Machinery breakdown", "Escalation"],
  marine: ["War & SRCC", "Warehouse to warehouse", "Customs duty", "Loading / unloading"],
  workmen_comp: ["Medical extension", "Occupational disease", "Sub-contractors", "Terrorism", "Common law liability", "Off-premises transit"],
  group_personal_accident: ["Weekly benefit (TTD)", "Medical extension", "Ambulance", "Education fund", "Funeral expenses", "Hospital cash", "Worldwide cover"],
  group_health: ["Maternity", "Baby day-1", "Parents", "Pre-existing waiver", "30-day waiver", "Corporate buffer", "OPD", "No room rent limit", "Co-pay waiver"],
  personal_accident: ["Weekly benefit (TTD)", "Medical extension", "Education fund", "Hospital cash"],
};
const LIFE_COVERS = ["Accidental death", "Disability", "Critical illness", "Terminal illness", "Waiver of premium", "Return of premium"];

const LIFE_KEYS = new Set(LIFE_POLICY_TYPES.map(([k]) => k));
export const typesFor = (journey: string | null): Array<[string, string]> => (journey === "ins_life" ? LIFE_POLICY_TYPES : GENERAL_POLICY_TYPES);
export const typeLabel = (t: string) => [...LIFE_POLICY_TYPES, ...GENERAL_POLICY_TYPES].find(([k]) => k === t)?.[1] ?? t;
export const fieldsFor = (t: string): RfqField[] => (LIFE_KEYS.has(t) ? LIFE_FIELDS : FIELDS[t] ?? FIELDS.general_other);
export const coversFor = (t: string): string[] => (LIFE_KEYS.has(t) ? LIFE_COVERS : COVERS[t] ?? []);
/** The type a new request opens on, from the opportunity's product. */
export const startingType = (product: string) => (product === "life_insurance" ? "term" : product === "health_insurance" ? "health" : "motor");

export const DECLINE_REASONS = ["Age or model not accepted", "Location not covered", "Past claims", "Declined by underwriting", "Rate not competitive", "Documents not given", "No reply in time", "Other"];

/** Keeps only the answers this policy type asks for. */
export function cleanDetails(type: string, raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key } of fieldsFor(type)) {
    const v = Object.hasOwn(raw, key) ? String(raw[key] ?? "").trim().slice(0, 2000) : "";
    if (v) out[key] = v;
  }
  return out;
}

export type QuoteStatus = "awaited" | "quoted" | "declined";
export type QuoteView = {
  id: string; insurer: string; email: string | null; status: QuoteStatus; askedAt: string | null; askedByMail: boolean; repliedAt: string | null;
  plan: string | null; sumInsured: number | null; netPremium: number | null; gst: number | null; premium: number | null;
  covers: string[]; notes: string | null; declineReason: string | null; recommended: boolean;
};
export type RfqView = {
  id: string; rfqNo: string; policyType: string; nature: RfqNature; sumInsured: number | null; details: Record<string, string>; covers: string[];
  notes: string | null; replyBy: string | null; sharedAt: string | null; quotes: QuoteView[];
  /** The comparison is due to the client; the quotes run out. */
  quoteDueOn?: string | null; validTill?: string | null;
  /** The policy this request renews. */
  renews?: { id: string; policyNumber: string | null; insurer: string; dueOn: string | null } | null;
};

/** Quotes with a premium, cheapest first. */
export const received = <Q extends { status: string; premium: number | null }>(quotes: readonly Q[]): Q[] =>
  quotes.filter((q) => q.status === "quoted" && Number(q.premium) > 0).sort((a, b) => Number(a.premium) - Number(b.premium));

export type RfqStage = "draft" | "sent" | "replies" | "shared";
export const STAGE_LABEL: Record<RfqStage, string> = { draft: "Not sent", sent: "Waiting for quotes", replies: "Quotes received", shared: "Sent to client" };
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
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

/** The request as label and value, in the order the form asks. */
export function requestLines(r: Pick<RfqView, "policyType" | "nature" | "sumInsured" | "details" | "covers" | "notes">): Array<[string, string]> {
  return [
    ["Policy", `${typeLabel(r.policyType)}, ${(NATURES.find(([k]) => k === r.nature)?.[1] ?? r.nature).toLowerCase()}`],
    ...(r.sumInsured ? [["Sum insured", inr(r.sumInsured)] as [string, string]] : []),
    ...fieldsFor(r.policyType).filter((x) => r.details[x.key]).map((x): [string, string] => [x.label, r.details[x.key]]),
    ...(r.covers.length ? [["Covers wanted", r.covers.join(", ")] as [string, string]] : []),
    ...(r.notes ? [["Notes", r.notes] as [string, string]] : []),
  ];
}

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

export function clientMail(v: { rfq: RfqView; client: string; firm: string; sender: string }): { subject: string; text: string } {
  const quotes = received(v.rfq.quotes), pick = quotes.find((q) => q.recommended);
  const label = typeLabel(v.rfq.policyType);
  return {
    subject: `Your ${label} insurance quotes`,
    text: [
      `Dear ${v.client},`, "",
      `We have received ${quotes.length} quote${quotes.length === 1 ? "" : "s"} for your ${label} insurance. The comparison is attached.`,
      ...(v.rfq.validTill ? [`These quotes are valid until ${day(v.rfq.validTill)}.`] : []),
      ...(pick ? ["", `We suggest ${pick.insurer}${pick.plan ? ` (${pick.plan})` : ""} at ${inr(Number(pick.premium))}.`] : []),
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
    line("Net premium", (q) => money(q.netPremium)), line("GST", (q) => money(q.gst)), line("Total premium", (q) => money(q.premium)),
    ...covers.map((c) => line(c, (q) => (q.covers.includes(c) ? "Yes" : "No"))),
    line("Notes", (q) => q.notes),
  ].filter((row) => row.slice(1).some((v) => v !== "-"));
  return { columns: ["Insurer", ...quotes.map((q) => `${q.insurer}${q.recommended ? " (our suggestion)" : ""}`)], rows };
}
