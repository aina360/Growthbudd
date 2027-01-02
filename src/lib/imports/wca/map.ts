/**
 * WCA CRM (We Care Assurance's own insurance CRM) → Aina, the pure part.
 *
 * WCA is closed once its policies, claims and files are here (2026-12-30). Its
 * export is one JSON file (WcaExport, made by `server/export-aina.js` in that
 * repo). Nothing here touches a database; tests/wca-import.test.ts covers it.
 *
 * Three things are easy to get wrong and are decided here once:
 *   · WCA keeps the premium of ONE payment; `annual_premium` is annualised.
 *   · A policy that was renewed is "matured", never "lapsed" (lost business).
 *   · Clients are matched by PAN, then by exact name with a second fact that
 *     agrees. Never by mobile alone: a family shares one.
 */

import { annualFrom } from "@/lib/insurance/premium";
import { isoDate, nameKey } from "../zoho/values";
import type { PolicyType } from "../zoho/io/modules";

export type WcaRow = Record<string, unknown>;
export type WcaExport = {
  source: "wca-crm";
  version: number;
  exportedAt: string;
  clients: WcaRow[];
  policies: WcaRow[];
  claims: WcaRow[];
  agencies?: WcaRow[];
  companies?: WcaRow[];
};

/** One line of text. WCA has non-breaking spaces read as Latin-1 ("RIVER\u00c2\u00a0WORKS"): the stray letter goes with the space. */
export const txt = (v: unknown): string => (v == null ? "" : String(v).replace(/\u00c2\u00a0/g, " ").replace(/\s+/g, " ").trim());
const orNull = (v: unknown): string | null => txt(v) || null;
const num = (v: unknown): number => {
  const n = Number(String(v ?? "").replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const int = (v: unknown): number | null => {
  const n = Math.round(num(v));
  return n > 0 && n < 200 ? n : null;
};
const day = (v: unknown): string | null => isoDate(txt(v)) ?? null;
const prune = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length)));

/** A choice as the form lists it, whatever its capitals; anything else as written. */
const oneOf = (v: unknown, ...options: string[]): string => options.find((o) => o.toLowerCase() === txt(v).toLowerCase()) ?? txt(v);

// ── Products ────────────────────────────────────────────────────────────────

const TYPES: Record<string, PolicyType> = {
  motor: "motor",
  health: "health",
  "super top up": "health",
  "critical illness": "critical_illness",
  "personal accident": "personal_accident",
  "group health": "group_health",
  "group personal accident": "group_personal_accident",
  "workmen compensation": "workmen_comp",
  travel: "travel",
  "marine cargo": "marine",
  "fire & property": "fire",
  "office premises": "fire",
  householder: "home",
  burglary: "burglary",
  term: "term",
  "group term life": "term",
  ulip: "ulip",
  // SISO is a unit-linked life plan, though WCA filed it under General.
  siso: "ulip",
};

/** WCA's insurance type → the policy type. Liability, Engineering, Money, CPM… have none of their own: general, with the product kept. */
export function wcaPolicyType(insuranceType: unknown, line?: unknown): PolicyType {
  const k = txt(insuranceType).toLowerCase();
  return TYPES[k] ?? (txt(line).toUpperCase() === "LI" ? "life_other" : "general_other");
}

/** One company, many spellings in WCA ("Nive Bupa Insurance Co ltd") → one name. A company not listed keeps its own. */
const INSURERS: Array<[RegExp, string]> = [
  [/^icici\s*pru/i, "ICICI Prudential Life Insurance"],
  [/^icici/i, "ICICI Lombard General Insurance"],
  [/^tata\s*a\.?i\.?a/i, "Tata AIA Life Insurance"],
  [/^tata/i, "Tata AIG General Insurance"],
  [/^baja\w*\s.*life|^bajaj\s*life/i, "Bajaj Allianz Life Insurance"],
  [/^baja/i, "Bajaj Allianz General Insurance"],
  [/digit/i, "Go Digit General Insurance"],
  [/^aditya\s*birla\s*(sun\s*life|life)/i, "Aditya Birla Sun Life Insurance"],
  [/^aditya/i, "Aditya Birla Health Insurance"],
  [/^niv[ae]|^max\s*bupa/i, "Niva Bupa Health Insurance"],
  [/^hdfc\s*(life|standard)/i, "HDFC Life Insurance"],
  [/^hdfc/i, "HDFC ERGO General Insurance"],
  [/^generali\s*central/i, "Generali Central Insurance"],
  [/^future/i, "Future Generali India Insurance"],
  [/^national/i, "National Insurance Company"],
  [/^united/i, "United India Insurance"],
  [/new\s*india/i, "The New India Assurance"],
  [/oriental/i, "The Oriental Insurance Company"],
  [/^iffco/i, "IFFCO Tokio General Insurance"],
  [/^sbi\s*life/i, "SBI Life Insurance"],
  [/^sbi/i, "SBI General Insurance"],
  [/^reliance/i, "Reliance General Insurance"],
  [/^star/i, "Star Health and Allied Insurance"],
  [/^care/i, "Care Health Insurance"],
  [/^asego/i, "Asego Global Travel Assistance"],
  [/^kotak.*life/i, "Kotak Mahindra Life Insurance"],
  [/^kotak/i, "Kotak Mahindra General Insurance"],
  [/^chola/i, "Cholamandalam MS General Insurance"],
  [/sundaram/i, "Royal Sundaram General Insurance"],
  [/^liberty/i, "Liberty General Insurance"],
  [/^magma/i, "Magma General Insurance"],
  [/^manipal|^cigna/i, "ManipalCigna Health Insurance"],
  [/^max\s*life|^axis\s*max/i, "Axis Max Life Insurance"],
  [/^lic\b|life insurance corporation/i, "Life Insurance Corporation of India"],
];
export function wcaInsurer(v: unknown): string {
  const s = txt(v);
  if (!s) return "";
  for (const [re, name] of INSURERS) if (re.test(s)) return name;
  return s;
}

/** What WCA records as paid for one payment, GST included. */
export const wcaPremium = (p: WcaRow): number => num(p.final_premium) || num(p.total_amount) || num(p.net_premium) + num(p.gst_amount);

const FREQ: Record<string, "single" | "annual" | "semi_annual" | "quarterly" | "monthly"> = {
  yearly: "annual", annual: "annual", "half yearly": "semi_annual", "half-yearly": "semi_annual", quarterly: "quarterly", monthly: "monthly", single: "single",
};

// ── Policies ────────────────────────────────────────────────────────────────

const DAY = 864e5;
const at = (d: string) => new Date(`${d}T00:00:00+05:30`).getTime();

export type WcaPolicy = {
  wcaId: string;
  wcaClientId: string;
  holder: string;
  owner: string;
  policyNumber: string | null;
  insurer: string;
  planName: string;
  policyType: PolicyType;
  sumAssured: number | null;
  annualPremium: number | null;
  frequency: "single" | "annual" | "semi_annual" | "quarterly" | "monthly";
  start: string | null;
  due: string | null;
  maturity: string | null;
  termYears: number | null;
  payingTermYears: number | null;
  lives: number | null;
  nominee: { name: string; relation: string | null } | null;
  status: "active" | "matured" | "lapsed" | "cancelled";
  lapseReason: string | null;
  /** WCA says the renewal was lost, and why. */
  notRenewed: string | null;
  details: Record<string, unknown>;
  remarks: string | null;
  createdAt: string | null;
  /** "assumed": WCA has a start and no end. "none": neither. */
  end: "known" | "assumed" | "none";
};

/** The end WCA has, unless it falls before the start: 43 policies end the day before they begin, the year never moved on. */
const endOf = (p: WcaRow): string | null => {
  const end = day(p.period_to), start = day(p.period_from);
  return end && start && end < start ? null : end;
};

const MONTHS = { monthly: 1, quarterly: 3, semi_annual: 6, annual: 12, single: 12 } as const;
/** WCA left the end date blank on some policies (mostly marine) or before the start: one period from the start, a year for a single premium. */
function assumedEnd(p: WcaRow): string | null {
  const start = day(p.commencement_date) ?? day(p.period_from);
  if (endOf(p) || !start) return null;
  const d = new Date(`${start}T00:00:00Z`);
  // An end one day before the start is a full year with the old year typed, however it is paid.
  const typo = !!day(p.period_to);
  d.setUTCMonth(d.getUTCMonth() + (typo ? 12 : MONTHS[FREQ[txt(p.policy_mode).toLowerCase()] ?? "annual"]));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The status today: cancelled and lost stay so; a finished policy that was renewed is matured, one that was not is lapsed. */
export function wcaPolicyStatus(p: WcaRow, today: string, renewed: ReadonlySet<string>): Pick<WcaPolicy, "status" | "lapseReason"> {
  const state = txt(p.policy_status).toLowerCase();
  if (state === "cancelled") return { status: "cancelled", lapseReason: orNull(p.lost_reason) };
  const due = endOf(p);
  const word = txt(p.renewal_status).toLowerCase();
  const over = !!due && at(due) + 30 * DAY < at(today);
  // No end date in WCA: over is over, but nothing says the business was lost.
  const guess = assumedEnd(p);
  if (guess && at(guess) < at(today) && state !== "lost" && word !== "lost") return { status: "matured", lapseReason: null };
  if (state === "lost" || word === "lost") return { status: "lapsed", lapseReason: orNull(p.lost_reason) ?? "Lost" };
  if (word === "renewed" && due && at(due) < at(today)) return { status: "matured", lapseReason: null };
  if (!over) return { status: "active", lapseReason: null };
  if (renewed.has(txt(p.id))) return { status: "matured", lapseReason: null };
  // Cover for one trip or one shipment ends with it; it is not lost business.
  const start = day(p.period_from), type = wcaPolicyType(p.insurance_type, p.insurance_line);
  if (type === "travel" || (type === "marine" && start && at(due) - at(start) <= 60 * DAY)) return { status: "matured", lapseReason: null };
  return { status: "lapsed", lapseReason: `Policy period ended ${due}; no renewal recorded` };
}

export function mapWcaPolicy(p: WcaRow, today: string, renewed: ReadonlySet<string> = new Set()): WcaPolicy {
  const frequency = FREQ[txt(p.policy_mode).toLowerCase()] ?? "annual";
  const paid = wcaPremium(p);
  const product = txt(p.product_name);
  const kind = txt(p.insurance_type);
  const nominee = txt(p.nominee_name);
  const life = txt(p.insurance_line).toUpperCase() === "LI";
  const members = txt(p.members_covered);
  const guess = assumedEnd(p), state = wcaPolicyStatus(p, today, renewed);
  const renewal = txt(p.business_type).toLowerCase() === "renewal";
  return {
    wcaId: txt(p.id),
    wcaClientId: txt(p.client_id),
    holder: txt(p.insured_name),
    owner: txt(p.assigned_to),
    policyNumber: orNull(p.policy_number),
    insurer: wcaInsurer(p.company_name),
    planName: product || kind || "Policy",
    policyType: wcaPolicyType(kind, p.insurance_line),
    sumAssured: num(p.sum_assured) || null,
    annualPremium: paid ? annualFrom(paid, frequency) : null,
    frequency,
    start: day(p.commencement_date) ?? day(p.period_from),
    // An assumed end is a renewal date only while the policy runs.
    due: endOf(p) ?? (state.status === "active" ? guess : null),
    end: endOf(p) ? "known" : guess ? "assumed" : "none",
    maturity: life ? day(p.maturity_date) : null,
    termYears: int(p.term_years),
    payingTermYears: int(p.ppt_years),
    lives: /^\d{1,4}$/.test(members) ? Number(members) : null,
    nominee: nominee ? { name: nominee.slice(0, 160), relation: orNull(p.nominee_relation) } : null,
    ...state,
    notRenewed: state.status === "lapsed" && [p.policy_status, p.renewal_status].some((x) => txt(x).toLowerCase() === "lost") ? state.lapseReason : null,
    // Keys the policy form and page read (lib/insurance/extra-fields.ts) + the WCA id.
    details: prune({
      wcaId: txt(p.id),
      product: kind,
      planVariant: txt(p.policy_type),
      businessType: renewal ? "renewal" : "new",
      periodFrom: day(p.period_from),
      vehicleRegNo: txt(p.reg_no),
      ncbPercent: txt(p.ncb_pct),
      idv: num(p.idv) || undefined,
      odPremium: num(p.od_premium) || undefined,
      tpPremium: num(p.tp_premium) || undefined,
      basicPremium: num(p.net_premium) || undefined,
      gstAmount: num(p.gst_amount) || undefined,
      cumulativeBonus: num(p.cumulative_bonus) || undefined,
      roomRentCapInr: num(p.room_rent) || undefined,
      roomRent: num(p.room_rent) ? undefined : txt(p.room_rent),
      addOnsText: txt(p.addon_name),
      paymentMode: txt(p.payment_type),
      paymentDate: day(p.payment_date),
      paymentRef: txt(p.payment_ref),
      agencyName: txt(p.agency_name),
      associate: txt(p.associate),
      nomineeAge: txt(p.nominee_age),
      groupHead: txt(p.group_head_name),
      currency: /^inr$/i.test(txt(p.currency)) ? undefined : txt(p.currency),
      renewalNote: txt(p.renewal_note),
      withUs: txt(p.policy_with_us),
      renewable: txt(p.renewable),
    }),
    remarks: [p.remarks == null ? "" : String(p.remarks).trim(), guess ? `${day(p.period_to) ? `End date in WCA is ${day(p.period_to)}, before the start` : "No end date in WCA"}; read as ${guess} from the start date.` : ""].filter(Boolean).join("\n").slice(0, 8000) || null,
    createdAt: day(txt(p.created_at).slice(0, 10)),
  };
}

/** Policies that a later one renewed: WCA's own link, or the same client and type starting within 60 days of its end. */
export function renewedIds(policies: WcaRow[]): Set<string> {
  const out = new Set<string>();
  const by = new Map<string, Array<{ id: string; start: number; end: number }>>();
  for (const p of policies) {
    if (txt(p.renewal_of)) out.add(txt(p.renewal_of));
    const s = day(p.period_from), e = endOf(p) ?? assumedEnd(p), c = txt(p.client_id);
    if (!s || !e || !c) continue;
    // Two cars of one owner are two policies: the vehicle is part of the match.
    const key = [c, wcaPolicyType(p.insurance_type, p.insurance_line), txt(p.reg_no).toUpperCase().replace(/[^A-Z0-9]/g, "")].join("|");
    (by.get(key) ?? by.set(key, []).get(key)!).push({ id: txt(p.id), start: at(s), end: at(e) });
  }
  for (const list of by.values()) {
    for (const p of list) {
      if (list.some((o) => o.id !== p.id && o.start > p.start && o.start >= p.end - 60 * DAY && o.start <= p.end + 60 * DAY)) out.add(p.id);
    }
  }
  return out;
}

// ── Claims ──────────────────────────────────────────────────────────────────

export type WcaClaim = {
  wcaId: string;
  wcaClientId: string;
  wcaPolicyId: string;
  title: string;
  claimant: string;
  owner: string;
  policyNumber: string | null;
  insurer: string;
  status: "claim_intimated" | "file_awaited" | "add_info_awaited" | "query" | "query_replied" | "under_process" | "settled_fully" | "settled_partially" | "rejected" | "withdrawn";
  claimMode: "cashless" | "reimbursement" | null;
  admissionDate: string | null;
  intimationDate: string | null;
  submissionDate: string | null;
  settlementDate: string | null;
  claimed: number;
  settled: number;
  comments: string | null;
  policyDetails: string | null;
  details: Record<string, unknown>;
  /** Closed in WCA with no settlement and no reason: said so in the report. */
  unclear: boolean;
};

function claimStatus(c: WcaRow): { status: WcaClaim["status"]; unclear: boolean } {
  const s = txt(c.status).toLowerCase();
  const settled = num(c.settlement_amount), claimed = num(c.claim_amount);
  const ok = (status: WcaClaim["status"]) => ({ status, unclear: false });
  if (/reject|repudiat/.test(s)) return ok("rejected");
  if (/withdraw/.test(s)) return ok("withdrawn");
  if (/settled/.test(s) || (s === "closed" && settled > 0)) return ok(settled > 0 && settled < claimed ? "settled_partially" : "settled_fully");
  if (s === "closed") return /reject|repudiat/i.test(txt(c.remarks)) ? ok("rejected") : { status: "withdrawn", unclear: true };
  if (/query.*repl/.test(s)) return ok("query_replied");
  if (/query/.test(s)) return ok("query");
  if (/document/.test(s)) return ok("add_info_awaited");
  if (/intimated/.test(s)) return ok("claim_intimated");
  if (/process|investigat|surveyor|defen[cs]e|assessment|approved/.test(s)) return ok("under_process");
  return ok("file_awaited");
}

export function mapWcaClaim(c: WcaRow): WcaClaim {
  const { status, unclear } = claimStatus(c);
  const mode = `${txt(c.claim_mode)} ${txt(c.claim_type)}`.toLowerCase();
  const word = txt(c.status);
  return {
    wcaId: txt(c.id),
    wcaClientId: txt(c.client_id),
    wcaPolicyId: txt(c.policy_id),
    title: txt(c.claim_title) || txt(c.claim_no) || `Claim ${txt(c.id)}`,
    claimant: txt(c.client_name) || txt(c.patient_name) || "Not recorded",
    owner: txt(c.owner),
    policyNumber: orNull(c.policy_no),
    insurer: wcaInsurer(c.company_name),
    status,
    claimMode: /cashless/.test(mode) ? "cashless" : /reimb|pre-?\s?post/.test(mode) ? "reimbursement" : null,
    admissionDate: day(c.admission_date),
    intimationDate: day(c.intimation_date) ?? day(c.claim_date),
    submissionDate: day(c.file_received_date),
    settlementDate: day(c.settlement_date),
    claimed: num(c.claim_amount) || num(c.settlement_amount),
    settled: num(c.settlement_amount),
    comments: [txt(c.claim_title), c.remarks == null ? "" : String(c.remarks).trim(), c.details == null ? "" : String(c.details).trim()].filter(Boolean).join("\n").slice(0, 8000) || null,
    policyDetails: [txt(c.claim_category), txt(c.claim_type), txt(c.policy_type)].filter(Boolean).join(" · ") || null,
    details: prune({
      wcaId: txt(c.id),
      // Its line, for a claim with no policy to take it from (lib/insurance/line-filter.ts).
      line: /^personal/i.test(txt(c.department)) ? "personal" : /^commercial/i.test(txt(c.department)) ? "commercial" : undefined,
      recentStatus: unclear ? "Closed in the old CRM, outcome not recorded" : word,
      claimTitle: txt(c.claim_title),
      claimCategory: oneOf(c.claim_category, "Corporate", "Personal"),
      claimNo: txt(c.claim_no),
      intimationNo: txt(c.intimation_no),
      patientName: txt(c.patient_name),
      hospitalName: txt(c.hospital_name),
      doctorName: txt(c.doctor_name),
      diagnosis: txt(c.diagnosis),
      vehicleNo: txt(c.vehicle_no),
      dischargeDate: day(c.discharge_date),
      fileReceivedOn: day(c.file_received_date),
      processDate: day(c.process_date),
      associates: txt(c.associates),
      deductionAmount: num(c.deduction) || undefined,
      approvedAmount: num(c.approved_amount) || undefined,
      approvalDate: day(c.approval_date),
      surveyDate: day(c.survey_date),
      surveyorName: txt(c.surveyor_name),
      pendingDocuments: txt(c.pending_documents),
      requiredDocuments: txt(c.required_documents),
      reinspectionDate: day(c.reinspection_date),
      reinspectionReason: txt(c.reinspection_reason),
      deliveryLocation: txt(c.delivery_location),
      deliveryDate: day(c.delivery_date),
      modeOfTransfer: oneOf(c.mode_of_transfer, "NEFT / RTGS", "Cheque", "UPI", "Cash", "Direct to hospital"),
      currency: /^inr$/i.test(txt(c.currency)) ? undefined : txt(c.currency),
      exchangeRate: num(c.exchange_rate) > 0 && num(c.exchange_rate) !== 1 ? num(c.exchange_rate) : undefined,
      productName: txt(c.claim_type),
    }),
    unclear,
  };
}

// ── Clients ─────────────────────────────────────────────────────────────────

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const cleanPan = (v: unknown): string => {
  const p = txt(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return PAN.test(p) ? p : "";
};
const last10 = (v: unknown): string => txt(v).replace(/\D/g, "").slice(-10);
/** "MR. RAMESH  SHAH" and "Ramesh Shah" are one name; so are "X Private Limited" and "X Pvt Ltd". */
export const personKey = (v: unknown): string =>
  nameKey(txt(v).replace(/^(mr|mrs|ms|miss|dr|smt|shri|master|m\/s)\.?\s+/i, "")).replace(/\bprivate\b/g, "pvt").replace(/\blimited\b/g, "ltd");

/** Of several clients with the PAN asked for (an owner and the owner's firm share one), the one the name says; a date of birth settles two of one name. */
function byNameOf(w: WcaRow, hits: AinaClient[]): AinaClient | null {
  const key = personKey(w.client_name), dob = day(w.dob);
  const same = hits.filter((c) => personKey(c.name) === key);
  if (same.length > 1) {
    const born = same.filter((c) => dob && day(c.dob) === dob);
    return born.length === 1 ? born[0] : null;
  }
  if (same.length) return same[0];
  // "Meera Meena Rao" and "Meera Rao": every word of one is in the other.
  const words = (s: string) => new Set(s.split(" ").filter(Boolean));
  const within = (a: Set<string>, b: Set<string>) => a.size > 1 && [...a].every((x) => b.has(x));
  const mine = words(key);
  const near = hits.filter((c) => { const its = words(personKey(c.name)); return within(its, mine) || within(mine, its); });
  return near.length === 1 ? near[0] : null;
}

export type AinaClient = { id: string; name: string; pan: string | null; phone: string | null; email: string | null; dob: string | null; rm_id: string | null; branch_id: string | null; zoho?: string | null };
export type ClientMatch = { client: AinaClient; how: "Zoho record" | "PAN" | "name + mobile" | "name + date of birth" | "name + email" | "only client with the name" } | { why: string };

/**
 * Which Aina client each WCA client is. PAN decides when both have one: two
 * people with one name and different PANs are never joined.
 */
export function matchWcaClients(wca: WcaRow[], aina: AinaClient[]): Map<string, ClientMatch> {
  const byPan = new Map<string, AinaClient[]>();
  const byName = new Map<string, AinaClient[]>();
  const push = (m: Map<string, AinaClient[]>, k: string, c: AinaClient) => k && (m.get(k) ?? m.set(k, []).get(k)!).push(c);
  for (const c of aina) {
    push(byPan, cleanPan(c.pan), c);
    push(byName, personKey(c.name), c);
  }
  const wcaNames = new Map<string, number>();
  for (const w of wca) {
    const k = personKey(w.client_name);
    wcaNames.set(k, (wcaNames.get(k) ?? 0) + 1);
  }
  const out = new Map<string, ClientMatch>();
  for (const w of wca) {
    const pan = cleanPan(w.pan_no), key = personKey(w.client_name);
    const named = byName.get(key) ?? [];
    out.set(txt(w.id), (() => {
      if (pan) {
        const hits = byPan.get(pan) ?? [];
        if (hits.length === 1) return { client: hits[0], how: "PAN" as const };
        const one = byNameOf(w, hits);
        if (one) return { client: one, how: "PAN" as const };
        if (hits.length > 1) return { why: "several clients carry this PAN" };
      }
      // By name, a different PAN on the other side rules a client out.
      const open = named.filter((c) => !pan || !cleanPan(c.pan) || cleanPan(c.pan) === pan);
      if (!open.length) return { why: named.length ? "a client with this name has a different PAN" : "not in Aina" };
      const agree = (how: "name + mobile" | "name + date of birth" | "name + email", f: (c: AinaClient) => boolean): ClientMatch | null => {
        const hit = open.filter(f);
        return hit.length === 1 ? { client: hit[0], how } : null;
      };
      const mobile = last10(w.mobile), dob = day(w.dob), email = txt(w.email).toLowerCase();
      return (mobile && agree("name + mobile", (c) => last10(c.phone) === mobile))
        || (dob && agree("name + date of birth", (c) => day(c.dob) === dob))
        || (email && agree("name + email", (c) => txt(c.email).toLowerCase() === email))
        || (open.length === 1 && wcaNames.get(key) === 1
          ? { client: open[0], how: "only client with the name" as const }
          : { why: "several clients have this name" });
    })());
  }
  return out;
}

export type ClientFind = (Extract<ClientMatch, { client: AinaClient }> & { trashed: boolean }) | { why: string };

/**
 * The live clients first, then the Trash (the firm's decision, 2026-12-30: its
 * insurance clients had been moved there five days before). A client in the
 * Trash is taken on a second fact that agrees, or on the name alone when no
 * live client has it. Two that fit are left for a person: never a new record.
 * Where several live clients carry the PAN and none has the name, the one in the
 * Trash with both is the one (a firm whose owner is still a client).
 *
 * The Zoho record a client came from (`zoho_id` in the file) beats all of it: it
 * is an id, not a guess. Only a PAN that says otherwise is stronger.
 */
export function findWcaClients(wca: WcaRow[], live: AinaClient[], trashed: AinaClient[]): Map<string, ClientFind> {
  const inBook = matchWcaClients(wca, live), inTrash = matchWcaClients(wca, trashed);
  const out = new Map<string, ClientFind>();
  const byZoho = (list: AinaClient[]) => {
    const m = new Map<string, AinaClient | null>();
    for (const c of list) if (c.zoho) m.set(c.zoho, m.has(c.zoho) ? null : c);
    return (w: WcaRow) => {
      const c = m.get(txt(w.zoho_id)), pan = cleanPan(w.pan_no);
      return c && !(pan && cleanPan(c.pan) && cleanPan(c.pan) !== pan) ? c : null;
    };
  };
  const zohoLive = byZoho(live), zohoTrash = byZoho(trashed);
  for (const w of wca) {
    const id = txt(w.id), a = inBook.get(id)!, b = inTrash.get(id)!;
    const here = zohoLive(w), gone = zohoTrash(w);
    if (here) { out.set(id, { client: here, how: "Zoho record", trashed: false }); continue; }
    if (gone && !("client" in a && a.how !== "only client with the name")) { out.set(id, { client: gone, how: "Zoho record", trashed: true }); continue; }
    const both = "client" in b && b.how === "PAN" && personKey(b.client.name) === personKey(w.client_name);
    const sure = "client" in b && b.how !== "only client with the name";
    if ("client" in a) {
      // The PAN itself, in the Trash, beats a live client who only shares the name.
      out.set(id, a.how === "only client with the name" && "client" in b && b.how === "PAN" ? { ...b, trashed: true } : { ...a, trashed: false });
    } else if ("client" in b && (a.why === "several clients carry this PAN" ? both : sure || a.why === "not in Aina")) {
      out.set(id, { ...b, trashed: true });
    } else if (a.why === "not in Aina" && "why" in b && b.why.startsWith("several")) {
      out.set(id, { why: "several clients in the Trash fit" });
    } else out.set(id, a);
  }
  return out;
}

/**
 * A file row marked `own_record: "yes"` is a client of its own although someone
 * else carries the same PAN: a firm and its owner, or two people a wrong PAN
 * had made one. So the PAN alone never finds it, only its Zoho record, or its
 * own name with the PAN or the mobile. "not in Aina" means it gets a record.
 */
export function findOwnRecord(w: WcaRow, live: AinaClient[], trashed: AinaClient[]): ClientFind {
  const zoho = txt(w.zoho_id), key = personKey(w.client_name), pan = cleanPan(w.pan_no), mobile = last10(w.mobile);
  const steps: Array<["Zoho record" | "PAN" | "name + mobile", (c: AinaClient) => boolean]> = [
    ["Zoho record", (c) => !!zoho && c.zoho === zoho],
    ["PAN", (c) => !!pan && cleanPan(c.pan) === pan && personKey(c.name) === key],
    ["name + mobile", (c) => mobile.length === 10 && last10(c.phone) === mobile && personKey(c.name) === key && !(pan && cleanPan(c.pan) && cleanPan(c.pan) !== pan)],
  ];
  for (const [how, fits] of steps) {
    for (const [list, inTrash] of [[live, false], [trashed, true]] as const) {
      const hits = list.filter(fits);
      if (hits.length === 1) return { client: hits[0], how, trashed: inTrash };
      if (hits.length > 1) return { why: "several clients fit" };
    }
  }
  return { why: "not in Aina" };
}
