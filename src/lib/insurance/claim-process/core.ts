/**
 * The health claim process (flag "insuranceClaimProcess", We Care): the route a
 * claim takes, the steps of that route, whose turn it is and by when, the
 * insurer's queries, the papers in the file and the bill sheet.
 *
 * Plain rules, no database: the claim page, the APIs and the reminder scan all
 * read this file. Times are India wall-clock text, "YYYY-MM-DD HH:MM".
 */

import type { CLAIM_STATUSES } from "@/db/schema/insurance_claims";
import { groupOfPolicyType } from "../claim-checklist";

export const CLAIM_PROCESS_FLAG = "insuranceClaimProcess";

export type ClaimStatus = (typeof CLAIM_STATUSES)[number];
export const ROUTES = ["cashless", "reimbursement", "pre_post"] as const;
export type Route = (typeof ROUTES)[number];
export const isRoute = (v: unknown): v is Route => (ROUTES as readonly unknown[]).includes(v);

export const ROUTE_LABEL: Record<Route, string> = { cashless: "Cashless", reimbursement: "Reimbursement", pre_post: "Pre / post hospitalisation" };
export const ROUTE_HINT: Record<Route, string> = {
  cashless: "The hospital and the insurer settle it between them.",
  reimbursement: "The client pays the hospital and we send the file.",
  pre_post: "Bills from before admission and after discharge.",
};
const CLOSED: readonly string[] = ["settled_fully", "settled_partially", "rejected", "withdrawn"];
export const isClosed = (status: string) => CLOSED.includes(status);

export const SENT_VIA = ["Online portal", "Soft copy (email)", "Hard copy"] as const;
/** How the file went, as the claim's own "Submitted mode". */
const SUBMITTED_MODE: Record<string, "online" | "email" | "physical"> = { "Online portal": "online", "Soft copy (email)": "email", "Hard copy": "physical" };

export type ClockKind = "intimation" | "preauth" | "discharge" | "reimb" | "query" | "payment" | "work" | "";
export type StepDef = {
  key: string; label: string; hint?: string;
  /** What the insurer's reply clock counts from here. */
  starts?: "preauth" | "discharge" | "reimb";
  amount?: "approved" | "settled"; ref?: string; via?: true;
  /** Only the people who may check a file can tick it. */
  check?: true;
};

const FILE_END: StepDef[] = [
  { key: "checked", label: "File checked", hint: "Checked and approved for sending.", check: true },
  { key: "file_sent", label: "File sent to the insurer", hint: "The insurer's reply time starts here.", starts: "reimb", via: true, ref: "Acknowledgement / courier no." },
  { key: "approved", label: "Claim approved", amount: "approved" },
  { key: "settled", label: "Claim settled", amount: "settled" },
];
export const STEPS: Record<Route, StepDef[]> = {
  cashless: [
    { key: "admitted", label: "Client told us, admission recorded", hint: "The hospital and the insurer handle it between them." },
    { key: "network_ok", label: "Hospital offers cashless with this insurer", hint: "If it does not, change the route to Reimbursement." },
    { key: "docs_sent", label: "Hospital sent the papers, insurer confirmed", hint: "The pre-authorisation time starts here.", starts: "preauth" },
    { key: "preauth_approved", label: "Pre-authorisation letter received", amount: "approved" },
    { key: "discharge_sent", label: "Discharge papers sent to the insurer", hint: "The discharge approval time starts here.", starts: "discharge" },
    { key: "final_approved", label: "Final approval letter received", amount: "approved" },
    { key: "settled", label: "Claim settled", amount: "settled" },
  ],
  reimbursement: [
    { key: "intimated", label: "Claim intimated to the insurer", hint: "Compulsory soon after admission.", ref: "Intimation no." },
    { key: "form_sent", label: "Claim form sent to the client", hint: "The client gets Part B filled by the hospital." },
    { key: "part_b", label: "Part B filled by the hospital", hint: "Signed and stamped." },
    { key: "file_received", label: "Hospital file received", hint: "All the papers, signed and stamped." },
    { key: "part_a", label: "Part A, KYC and bank details filled" },
    { key: "bill_sheet", label: "Bill sheet made", hint: "List the bills below, then print the sheet for the file." },
    ...FILE_END,
  ],
  pre_post: [
    { key: "bills_collected", label: "Bills and papers collected", hint: "With prescriptions and reports." },
    { key: "part_a", label: "Part A filled", hint: "Part B is not needed." },
    { key: "bill_sheet", label: "Bill sheet made", hint: "Any bill outside the allowed days is marked." },
    ...FILE_END,
  ],
};

export type PaperDef = { key: string; label: string; group: string; extra?: boolean };
const paper = (group: string, rows: Array<[string, string]>): PaperDef[] => rows.map(([key, label]) => ({ key, label, group }));
const KYC = paper("For the file", [["aadhaar", "Aadhaar card"], ["pan", "PAN card"], ["policy_copy", "Policy copy"], ["cheque", "Cancelled cheque"], ["photo", "Passport-size photo (policy holder)"]]);
const STAMPED = paper("Before sending", [["stamped", "All papers signed and stamped"]]);
export const PAPERS: Record<Route, PaperDef[]> = {
  cashless: [
    ...paper("Hospital desk", [["preauth_form", "Pre-authorisation form"], ["id_card", "Photo ID and policy / health card"]]),
    ...paper("Letters", [["preauth_letter", "Pre-authorisation approval letter"], ["final_letter", "Final approval / claim statement letter"]]),
  ],
  reimbursement: [
    ...paper("Claim papers", [
      ["part_a", "Claim form Part A (client)"], ["part_b", "Claim form Part B (hospital, signed and stamped)"], ["discharge_summary", "Discharge summary"],
      ["hospital_reg", "Hospital registration / BMW certificate"], ["final_bill", "Final bill and receipt"], ["consultation", "Consultation papers"],
      ["reports", "Reports (lab, X-ray, endoscopy…)"], ["prescriptions", "Prescriptions"], ["pharmacy", "Pharmacy bills"],
    ]),
    ...KYC, ...STAMPED,
  ],
  pre_post: [
    ...paper("Claim papers", [
      ["part_a", "Claim form Part A"], ["discharge_summary", "Discharge summary (copy)"], ["pre_bills", "Bills before admission"], ["post_bills", "Bills after discharge"],
      ["consultation", "Consultation papers"], ["prescriptions", "Prescriptions"], ["reports", "Reports"],
    ]),
    ...KYC, ...STAMPED,
  ],
};
export const BILL_TYPES = ["Hospital", "Pharmacy", "Lab / Tests", "Consultation", "Other"] as const;

// ── Reply times ─────────────────────────────────────────────────────────────

export const DEFAULT_TIMES = { intimationHours: 24, preauthHours: 2, dischargeHours: 3, reimbDays: 15, preDays: 60, postDays: 90 };
export type Times = typeof DEFAULT_TIMES;
export type TimeKey = keyof Times;
export const TIME_FIELDS: Array<{ key: TimeKey; label: string; unit: "hours" | "days" }> = [
  { key: "intimationHours", label: "Intimation after admission", unit: "hours" },
  { key: "preauthHours", label: "Cashless pre-authorisation", unit: "hours" },
  { key: "dischargeHours", label: "Cashless discharge approval", unit: "hours" },
  { key: "reimbDays", label: "Reply on a claim file", unit: "days" },
  { key: "preDays", label: "Bills before admission", unit: "days" },
  { key: "postDays", label: "Bills after discharge", unit: "days" },
];
/** Only whole, sensible numbers for known keys. */
export function cleanTimes(src: unknown): Partial<Times> {
  const s = (src && typeof src === "object" ? src : {}) as Record<string, unknown>, out: Partial<Times> = {};
  for (const { key } of TIME_FIELDS) {
    const n = Number(s[key]);
    if (s[key] !== "" && s[key] != null && Number.isInteger(n) && n > 0 && n <= 1000) out[key] = n;
  }
  return out;
}
/** The firm's times, with the insurer's own over them. */
export const timesFor = (firm: unknown, insurer: unknown): Times => ({ ...DEFAULT_TIMES, ...cleanTimes(firm), ...cleanTimes(insurer) });

export const CLOCK_LABEL: Partial<Record<ClockKind, string>> = {
  intimation: "Intimation to the insurer", preauth: "Pre-authorisation reply", discharge: "Discharge approval", reimb: "Reply on the claim file",
};

// ── Wall-clock arithmetic (no zone comes into it) ───────────────────────────

export const istNow = (now = new Date()): string => now.toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16);
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);
const isAt = (v: string) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v) && !Number.isNaN(ms(v));
const ms = (at: string) => Date.parse(`${at.replace(" ", "T")}:00Z`);
const back = (n: number) => new Date(n).toISOString().slice(0, 16).replace("T", " ");
export const addHours = (at: string, h: number) => back(ms(at) + h * 3_600_000);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** India wall-clock text → the instant, for a timestamptz column. */
export const instant = (at: string): Date => new Date(`${at.replace(" ", "T")}:00+05:30`);
export const dmy = (v: string | null | undefined) => (isDay(v) ? v.slice(0, 10).split("-").reverse().join("-") + v.slice(10) : v ?? "");
/** "in 3 h 20 min", "2 days late". */
export function gap(due: string, now = istNow()): string {
  const mins = Math.round((ms(due) - ms(now)) / 60_000), n = Math.abs(mins);
  const t = n < 60 ? `${n} min` : n < 48 * 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}` : `${Math.floor(n / 1440)} days`;
  return mins >= 0 ? `in ${t}` : `${t} late`;
}
/** Hours before the due time at which it is worth saying so. */
export const WARN_HOURS: Partial<Record<ClockKind, number>> = { preauth: 0.5, discharge: 0.5, intimation: 6, reimb: 48 };
export const dueTone = (due: string, kind: ClockKind, now = istNow()): "late" | "soon" | "ok" =>
  now >= due ? "late" : now >= addHours(due, -(WARN_HOURS[kind] ?? 1)) ? "soon" : "ok";

// ── One claim's progress ────────────────────────────────────────────────────

export type StepDone = {
  at: string; by: string; note?: string; via?: string; ref?: string; amount?: number;
  /** Ticked from the claim's own dates when the route was chosen. */
  fromClaim?: true;
  /** What the step changed on the claim, as [before, after], so undoing puts it back. */
  was?: Record<string, [unknown, unknown]>;
};
export type Query = { id: string; at: string; details: string; documents: string; by: string; toldAt?: string; repliedAt?: string; reply?: string; repliedBy?: string };
export type Bill = { date: string; no: string; from: string; type: string; amount: number };
export type Process = {
  steps: Record<string, StepDone>;
  papers: Record<string, { state: "got" | "na"; at: string; by: string }>;
  extraPapers: Array<{ key: string; label: string }>;
  queries: Query[];
  bills: Bill[];
  rejected?: { at: string; note: string };
  log: Array<{ at: string; by: string; text: string }>;
};
export const readProcess = (raw: unknown): Process => {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Process>;
  return { steps: p.steps ?? {}, papers: p.papers ?? {}, extraPapers: p.extraPapers ?? [], queries: p.queries ?? [], bills: p.bills ?? [], log: p.log ?? [], ...(p.rejected ? { rejected: p.rejected } : {}) };
};

/** The parts of a claim the process reads and writes. Dates are "YYYY-MM-DD". */
export type ClaimFacts = {
  status: ClaimStatus; claimMode: string | null;
  admissionDate: string | null; intimationDate: string | null; submissionDate: string | null; settlementDate: string | null;
  claimedAmount: number; settledAmount: number; submittedMode: string | null;
  details: Record<string, unknown>;
};
const detail = (c: ClaimFacts, k: string) => (c.details[k] == null ? "" : String(c.details[k]).trim());
/** The admission, as both the claim page's fields and the clock read it. */
export const admissionTime = (c: ClaimFacts) => (/^\d{2}:\d{2}$/.test(detail(c, "admissionTime")) ? detail(c, "admissionTime") : "");

export type Clock = { waiting: "us" | "insurer" | "client" | ""; kind: ClockKind; since: string; due: string };
const NO_CLOCK: Clock = { waiting: "", kind: "", since: "", due: "" };

/** Whose turn it is and, where someone is on a clock, since when and until when. */
export function clockOf(route: Route, c: ClaimFacts, p: Process, t: Times): Clock {
  if (isClosed(c.status)) return NO_CLOCK;
  const st = p.steps, open = p.queries.filter((q) => !q.repliedAt);
  if (open.length) return { waiting: "client", kind: "query", since: open.map((q) => q.at).sort()[0], due: "" };
  const running: [ClockKind, string, number] | null = route === "cashless"
    ? (st.discharge_sent && !st.final_approved ? ["discharge", st.discharge_sent.at, t.dischargeHours]
      : st.docs_sent && !st.preauth_approved && !st.discharge_sent && !st.final_approved ? ["preauth", st.docs_sent.at, t.preauthHours] : null)
    : st.file_sent && !st.approved ? ["reimb", st.file_sent.at, t.reimbDays * 24] : null;
  if (running) {
    // From the later of when the papers went and when the last query was answered.
    const [kind, sent, hours] = running;
    const since = p.queries.reduce((a, q) => (q.repliedAt && q.repliedAt > a ? q.repliedAt : a), sent);
    return { waiting: "insurer", kind, since, due: addHours(since, hours) };
  }
  const approved = st.approved ?? st.final_approved;
  if (approved) return { waiting: "insurer", kind: "payment", since: approved.at, due: "" };
  if (route === "reimbursement" && !st.intimated && isDay(c.admissionDate)) {
    const day = c.admissionDate.slice(0, 10), time = admissionTime(c), since = `${day} ${time || "00:00"}`;
    // Without the time of admission, the end of the last day it can run to.
    return { waiting: "us", kind: "intimation", since, due: time ? addHours(since, t.intimationHours) : `${addDays(day, Math.max(1, Math.round(t.intimationHours / 24)))} 23:59` };
  }
  return { ...NO_CLOCK, waiting: "us", kind: "work" };
}

/** A claim already under way when its route is chosen: what its own dates say is ticked for it. */
export function seed(route: Route, c: ClaimFacts, p: Process): Process {
  const steps = { ...p.steps };
  const put = (key: string, day: string | null | undefined, more: Partial<StepDone> = {}) => {
    if (isDay(day) && !steps[key] && STEPS[route].some((s) => s.key === key)) steps[key] = { at: `${day.slice(0, 10)} 00:00`, by: "", fromClaim: true, ...more };
  };
  put("admitted", c.admissionDate);
  if (c.intimationDate) put("intimated", c.intimationDate, detail(c, "intimationNo") ? { ref: detail(c, "intimationNo") } : {});
  put("file_received", detail(c, "fileReceivedOn"));
  const approvedOn = detail(c, "approvalDate"), approved = Number(detail(c, "approvedAmount")) || 0;
  if (approvedOn || c.status.startsWith("settled")) {
    const day = approvedOn || c.settlementDate, amount = approved > 0 ? { amount: approved } : {};
    put("approved", day, amount); put("final_approved", day, amount);
  }
  if (c.status.startsWith("settled")) put("settled", c.settlementDate, c.settledAmount > 0 ? { amount: c.settledAmount } : {});
  return { ...p, steps };
}

/** The route a claim's recorded mode already says, if any. */
export const routeOfMode = (mode: string | null | undefined): Route | null => (mode === "cashless" || mode === "reimbursement" ? mode : null);

/** Is this a hospital claim? By its policy; with none linked, by what the claim itself says. */
export function isHealthClaim(c: { policyType: string | null | undefined; claimMode: string | null; details: Record<string, unknown> | null }): boolean {
  if (routeOfMode(c.claimMode)) return true;
  const group = groupOfPolicyType(c.policyType);
  if (group) return group === "health" || group === "ghi";
  const d = c.details ?? {}, product = String(d.productName ?? "").trim();
  if (product) return /health|mediclaim|\bghi\b|\bgmc\b|personal/i.test(product);
  return !d.vehicleNo;
}

// ── Actions ─────────────────────────────────────────────────────────────────

export type Action =
  | { do: "route"; route: Route }
  | { do: "step"; key: string; at?: string; note?: string; ref?: string; via?: string; amount?: number | null }
  | { do: "unstep"; key: string }
  | { do: "reject"; note: string }
  | { do: "query_add"; at?: string; details?: string; documents?: string }
  | { do: "query_reply"; id: string; at?: string; note?: string }
  | { do: "query_told"; id: string }
  | { do: "query_delete"; id: string }
  | { do: "paper"; key: string; state: "got" | "na" | "" }
  | { do: "paper_add"; label: string }
  | { do: "paper_remove"; key: string }
  | { do: "bills"; bills: Array<Partial<Bill>>; useTotal?: boolean };

export type Actor = { name: string; canCheck: boolean; needCheck: boolean; now: string; id: () => string };
export class ClaimError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

/** Fields a step may set: a claim column, or "details.<key>". */
type Fields = Record<string, unknown>;
const text = (v: unknown, n = 1000) => String(v ?? "").trim().slice(0, n);
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** What finishing a step says about the claim itself. */
const STATUS_OF: Record<string, ClaimStatus> = {
  form_sent: "file_awaited", file_received: "file_received", bills_collected: "file_received", docs_sent: "under_process", discharge_sent: "under_process", file_sent: "under_process",
};
/** A step never moves a claim back: a form sent late does not undo "Under process". */
const RANK: ClaimStatus[] = ["empty", "claim_intimated", "file_awaited", "file_received", "add_info_awaited", "query", "query_replied", "under_process"];
const further = (from: ClaimStatus, to: ClaimStatus) => RANK.indexOf(to) > RANK.indexOf(from);

export const valueOf = (c: ClaimFacts, field: string): unknown => {
  const v = field.startsWith("details.") ? c.details[field.slice(8)] : c[field as keyof ClaimFacts];
  return v === undefined || v === "" ? null : v;
};
export function withFields(c: ClaimFacts, set: Fields): ClaimFacts {
  const out = { ...c, details: { ...c.details } } as ClaimFacts & Record<string, unknown>;
  for (const [k, v] of Object.entries(set)) {
    if (!k.startsWith("details.")) out[k] = v;
    else if (v === null) delete out.details[k.slice(8)];
    else out.details[k.slice(8)] = v;
  }
  return out;
}

/**
 * One thing a person did. Returns the route, the process and the claim fields
 * it changes, and a line for the log; throws ClaimError when it may not be done.
 */
export function applyAction(route: Route | null, c: ClaimFacts, before: Process, a: Action, me: Actor): { route: Route; process: Process; set: Fields; log?: string } {
  const p: Process = structuredClone(before);
  const whenOf = (v: string | undefined): string => {
    if (!v) return me.now;
    const at = v.replace("T", " ").slice(0, 16);
    if (!isAt(at) || at > addHours(me.now, 0.1)) throw new ClaimError("Check the date and time: it cannot be in the future.");
    return at;
  };
  const queryOf = (id: string) => {
    const q = p.queries.find((x) => x.id === id);
    if (!q) throw new ClaimError("That query is no longer there.", 404);
    return q;
  };

  if (a.do === "route") {
    if (a.route === route) return { route: a.route, process: p, set: {} };
    return {
      route: a.route, process: seed(a.route, c, p), set: { claimMode: a.route === "cashless" ? "cashless" : "reimbursement" },
      log: route ? `Route changed from ${ROUTE_LABEL[route]} to ${ROUTE_LABEL[a.route]}` : `Route: ${ROUTE_LABEL[a.route]}`,
    };
  }
  if (!route) throw new ClaimError("Choose the claim route first.");
  const defs = STEPS[route];

  switch (a.do) {
    case "step": {
      const def = defs.find((s) => s.key === a.key);
      if (!def) throw new ClaimError("That step is not part of this route.");
      if (p.steps[def.key]) throw new ClaimError("That step is already done.", 409);
      const at = whenOf(a.at);
      if (def.check && !me.canCheck) throw new ClaimError("You are not on the list of people who check claim files.", 403);
      if (def.key === "file_sent" && me.needCheck && !p.steps.checked) throw new ClaimError("The file has to be checked before it is sent.");
      if (def.via && !(SENT_VIA as readonly string[]).includes(a.via ?? "")) throw new ClaimError("Choose how the file was sent.");
      const row: StepDone = { at, by: me.name }, set: Fields = {}, day = at.slice(0, 10);
      if (text(a.note)) row.note = text(a.note);
      if (def.ref && text(a.ref, 120)) row.ref = text(a.ref, 120);
      if (def.via) { row.via = a.via; set.submittedMode = SUBMITTED_MODE[a.via!]; }
      const amount = def.amount && Number(a.amount) > 0 ? Number(a.amount) : 0;
      if (amount) row.amount = amount;

      if (def.key === "intimated") {
        if (!c.intimationDate) set.intimationDate = day;
        if (row.ref && !detail(c, "intimationNo")) set["details.intimationNo"] = row.ref;
        if (c.status === "empty") set.status = "claim_intimated";
      }
      if (def.key === "admitted" && !c.admissionDate) set.admissionDate = day;
      if (def.key === "file_received" && !detail(c, "fileReceivedOn")) set["details.fileReceivedOn"] = day;
      if ((def.key === "file_sent" || def.key === "docs_sent") && !c.submissionDate) set.submissionDate = day;
      if (def.amount === "approved" && amount) set["details.approvedAmount"] = amount;
      if (def.key === "approved" || def.key === "final_approved") {
        if (!detail(c, "approvalDate")) set["details.approvalDate"] = day;
        set["details.recentStatus"] = "Approved";
        if (further(c.status, "under_process")) set.status = "under_process";
      }
      if (STATUS_OF[def.key] && further(c.status, STATUS_OF[def.key])) set.status = STATUS_OF[def.key];
      if (def.key === "settled") {
        const paid = amount || c.settledAmount;
        if (!(paid > 0)) throw new ClaimError("Give the settled amount.");
        set.settledAmount = row.amount = paid;
        if (!c.settlementDate) set.settlementDate = day;
        set.status = c.claimedAmount > 0 && paid < c.claimedAmount ? "settled_partially" : "settled_fully";
        set["details.recentStatus"] = "Settled";
      }
      const was = Object.fromEntries(Object.entries(set).filter(([k, v]) => valueOf(c, k) !== v).map(([k, v]) => [k, [valueOf(c, k), v] as [unknown, unknown]]));
      if (Object.keys(was).length) row.was = was;
      p.steps[def.key] = row;
      return { route, process: p, set, log: [def.label, dmy(at), row.via, row.ref, row.amount ? rupees(row.amount) : ""].filter(Boolean).join(", ") };
    }
    case "unstep": {
      const def = defs.find((s) => s.key === a.key), done = def && p.steps[def.key];
      if (!def || !done) throw new ClaimError("That step is not done.");
      if (def.check && !me.canCheck) throw new ClaimError("You are not on the list of people who check claim files.", 403);
      const set: Fields = {};
      // Only what still holds the value this step gave it: a later edit stays.
      for (const [k, [old, now]] of Object.entries(done.was ?? {})) if (valueOf(c, k) === now) set[k] = old ?? (k === "status" ? "claim_intimated" : k === "settledAmount" ? 0 : null);
      delete p.steps[def.key];
      return { route, process: p, set, log: `Undone: ${def.label}` };
    }
    case "reject": {
      const note = text(a.note);
      if (!note) throw new ClaimError("Write why the insurer rejected the claim.");
      if (isClosed(c.status)) throw new ClaimError("This claim is already closed.", 409);
      p.rejected = { at: me.now, note };
      return { route, process: p, set: { status: "rejected", "details.recentStatus": "Rejected" }, log: `Rejected by the insurer: ${note}` };
    }
    case "query_add": {
      const at = whenOf(a.at), details = text(a.details, 2000), documents = text(a.documents, 2000);
      if (!details && !documents) throw new ClaimError("Write what the insurer has asked for.");
      if (isClosed(c.status)) throw new ClaimError("This claim is closed.", 409);
      p.queries.push({ id: me.id(), at, details, documents, by: me.name });
      return { route, process: p, set: { status: "query", ...(documents ? { "details.pendingDocuments": documents } : {}) }, log: `Query from the insurer: ${details || documents}` };
    }
    case "query_reply": {
      const q = queryOf(a.id), at = whenOf(a.at);
      if (at < q.at) throw new ClaimError("The reply cannot be before the query.");
      Object.assign(q, { repliedAt: at, reply: text(a.note, 2000), repliedBy: me.name });
      const last = !p.queries.some((x) => !x.repliedAt);
      return { route, process: p, set: last ? { "details.pendingDocuments": null, ...(c.status === "query" ? { status: "query_replied" } : {}) } : {}, log: `Query answered ${dmy(at)}` };
    }
    case "query_told": {
      queryOf(a.id).toldAt = me.now;
      return { route, process: p, set: {}, log: "Client told about the query" };
    }
    case "query_delete": {
      const q = queryOf(a.id);
      p.queries = p.queries.filter((x) => x.id !== q.id);
      const left = p.queries.filter((x) => !x.repliedAt), set: Fields = {};
      if (!left.length) {
        if (q.documents && detail(c, "pendingDocuments") === q.documents) set["details.pendingDocuments"] = null;
        if (c.status === "query") set.status = p.queries.length ? "query_replied" : "under_process";
      }
      return { route, process: p, set, log: `Query removed: ${q.details || q.documents}` };
    }
    case "paper": {
      if (![...PAPERS[route], ...p.extraPapers].some((d) => d.key === a.key)) throw new ClaimError("That document is not on the list.");
      if (a.state) p.papers[a.key] = { state: a.state, at: me.now, by: me.name }; else delete p.papers[a.key];
      return { route, process: p, set: {} };
    }
    case "paper_add": {
      const label = text(a.label, 120);
      if (!label) throw new ClaimError("Write the name of the document.");
      if (p.extraPapers.length >= 40) throw new ClaimError("That is enough documents for one claim.");
      p.extraPapers.push({ key: `x_${me.id()}`, label });
      return { route, process: p, set: {} };
    }
    case "paper_remove": {
      p.extraPapers = p.extraPapers.filter((d) => d.key !== a.key);
      delete p.papers[a.key];
      return { route, process: p, set: {} };
    }
    case "bills": {
      if (a.bills.length > 300) throw new ClaimError("A bill sheet can hold 300 bills.");
      p.bills = a.bills.map((x) => ({
        date: isDay(x.date) ? x.date.slice(0, 10) : "", no: text(x.no, 60), from: text(x.from, 160),
        type: (BILL_TYPES as readonly string[]).includes(x.type ?? "") ? x.type! : "Other", amount: Math.round(Math.max(0, Number(x.amount) || 0) * 100) / 100,
      })).filter((x) => x.date || x.no || x.from || x.amount);
      const total = billTotal(p.bills);
      return { route, process: p, set: a.useTotal && total > 0 ? { claimedAmount: total } : {}, log: `Bill sheet saved: ${p.bills.length} bill${p.bills.length === 1 ? "" : "s"}, ${rupees(total)}` };
    }
  }
}

export const billTotal = (bills: Array<Pick<Bill, "amount">>) => Math.round(bills.reduce((n, b) => n + (Number(b.amount) || 0), 0) * 100) / 100;

/** On a pre / post claim a bill has to fall in the days before admission or after discharge. */
export function billFlag(route: Route, date: string, admission: string | null, discharge: string | null, t: Times): string {
  if (route !== "pre_post" || !date || !isDay(admission)) return "";
  const adm = admission.slice(0, 10), dis = isDay(discharge) ? discharge.slice(0, 10) : "";
  if (date < addDays(adm, -t.preDays)) return `More than ${t.preDays} days before admission`;
  if (date < adm) return "";
  if (!dis || date <= dis) return "During the hospital stay: belongs to the main claim";
  return date > addDays(dis, t.postDays) ? `More than ${t.postDays} days after discharge` : "";
}

// ── Insurers ────────────────────────────────────────────────────────────────

const FILLER = new Set(["the", "co", "company", "ltd", "limited", "insurance", "general", "assurance", "india", "of", "pvt", "private"]);
/** Insurer names are written many ways ("… Co. Ltd.", "… Company Limited"): compare the part that names them. */
export const insurerKey = (v: string | null | undefined): string =>
  String(v ?? "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w && !FILLER.has(w)).join(" ");

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
/** "a@x.in, b@y.in" → the addresses, or null when one of them is not an address. */
export function emailList(v: string | null | undefined): string[] | null {
  const all = String(v ?? "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  return all.every((x) => EMAIL.test(x)) ? all : null;
}

// ── Mails a person sends from the claim ─────────────────────────────────────

export const MAIL_KINDS = ["intimation", "form", "query"] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
const BLANK = "__________";

export function mailDraft(kind: MailKind, o: {
  client: string; insurer: string; policyNo: string | null; admissionDate: string | null; details: Record<string, unknown>; formName: string | null; sender: string; firm: string; query?: Query | null;
}): { subject: string; body: string; missing: boolean } {
  const d = (k: string) => String(o.details[k] ?? "").trim() || BLANK, has = (k: string) => String(o.details[k] ?? "").trim();
  const policy = o.policyNo || BLANK, sign = `Regards,\n${[o.sender, o.firm].filter(Boolean).join("\n")}`;
  const para = (...x: Array<string | false | null | undefined>) => x.filter(Boolean).join("\n\n");
  let subject: string, body: string;
  if (kind === "intimation") {
    const discharge = has("dischargeDate") ? dmy(has("dischargeDate").slice(0, 10)) : has("expectedDischarge") ? `${dmy(has("expectedDischarge").slice(0, 10))} (expected)` : BLANK;
    subject = `Claim intimation: policy ${policy}, ${d("patientName")}`;
    body = para("Dear Team,", "Please register the following reimbursement claim intimation.", [
      `Policy no.: ${policy}`, `Insured: ${o.client}`, `Patient: ${d("patientName")}`, `Hospital: ${d("hospitalName")}`, `Hospital address: ${d("hospitalAddress")}`,
      `Hospital contact: ${d("hospitalPhone")}`, `Hospital email: ${d("hospitalEmail")}`,
      `Date of admission: ${isDay(o.admissionDate) ? dmy(o.admissionDate.slice(0, 10)) + (has("admissionTime") ? ` ${has("admissionTime")}` : "") : BLANK}`,
      `Date of discharge: ${discharge}`, `Reason for admission / diagnosis: ${d("diagnosis")}`,
    ].join("\n"), `${o.formName ? "The claim form is attached. " : ""}Kindly confirm the intimation and share the claim number.`, sign);
  } else if (kind === "form") {
    subject = `Claim form for ${d("patientName")}, policy ${policy}`;
    body = para(`Dear ${o.client},`, `${o.formName ? "The claim form is attached. " : ""}Please do the following for your claim with ${o.insurer}:`, [
      "1. Print the claim form and give it to the hospital.", "2. Ask the hospital to fill Part B, and to sign and stamp it.",
      "3. Collect the complete file from the hospital: discharge summary, final bill and receipt, reports, prescriptions, pharmacy bills, consultation papers and the hospital registration certificate, every paper signed and stamped.",
      "4. Keep ready: Aadhaar card, PAN card, a cancelled cheque and a passport-size photo of the policy holder.",
    ].join("\n"), "Send the file to us once it is ready. We will fill Part A, check it and send it to the insurer.", sign);
  } else {
    const papers = (o.query?.documents ?? "").split(/\r?\n|;/).map((x) => x.trim()).filter(Boolean).map((x) => `• ${x}`).join("\n");
    subject = `${o.insurer} needs a little more for your claim${has("claimNo") || has("intimationNo") ? ` ${has("claimNo") || has("intimationNo")}` : ""}`;
    body = para(`Dear ${o.client},`, `${o.insurer} is checking the claim${has("patientName") ? ` for ${has("patientName")}` : ""} and has asked for the following:`, o.query?.details, papers,
      "Please send these to us as early as you can. The insurer continues with the claim only after it receives them.", sign);
  }
  return { subject, body, missing: `${subject}\n${body}`.includes(BLANK) };
}
