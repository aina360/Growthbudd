/**
 * FinFreedom33 LLP's Zoho modules other than Contacts (2026-12-23). Pure: Zoho API records in,
 * the shapes the shared importers (modules.ts, run-meetings.ts, run-business.ts) read out.
 *
 *  - Owners: every Zoho user lookup is rewritten to the matching Aina user's email (`ownerMap`), so
 *    the importers' own "user by name or email" lookup finds them. A Zoho user with no Aina user is
 *    left as Zoho's name; the importers report it, and the load stops (or hands it to the importer)
 *    only when the person chooses.
 *  - Nothing is invented: a value Zoho does not hold stays empty.
 */

import { cell, isoDate, nameKey, zohoId } from "../values";
import { num, ref, when, type MappedTask, type ZohoRecord } from "../modules";
import { na } from "./contacts";

type Rec = Record<string, unknown>;

// ── owners ───────────────────────────────────────────────────────────────────

export type AinaUser = { id: string; name: string; email: string };
export type OwnerTarget = { zohoName: string; email: string | null; ainaName: string | null };

/** "SOLANKI RAVI" and "Ravi Solanki" are one person: the words, lower-cased and sorted. */
export const wordKey = (name: string): string =>
  nameKey(name).split(/\s+/).filter(Boolean).sort().join(" ");

/**
 * Each Zoho user (id → who) against the firm's Aina users: by email, then by name, then by the
 * same words in any order. A deleted duplicate (Zoho lists Drishti Ahuja twice) resolves to the same person.
 */
export function ownerMap(zohoUsers: Rec[], aina: AinaUser[]): Map<string, OwnerTarget> {
  const byEmail = new Map<string, AinaUser>();
  const byName = new Map<string, AinaUser>();
  const byWords = new Map<string, AinaUser>();
  for (const u of aina) {
    if (u.email) byEmail.set(u.email.trim().toLowerCase(), u);
    if (u.name) {
      byName.set(nameKey(u.name), u);
      byWords.set(wordKey(u.name), u);
    }
  }
  const out = new Map<string, OwnerTarget>();
  for (const z of zohoUsers) {
    const id = zohoId(z.id);
    if (!id) continue;
    const name = na(z.full_name) || na(z.name) || [na(z.first_name), na(z.last_name)].filter(Boolean).join(" ");
    const email = na(z.email).toLowerCase();
    const hit = (email ? byEmail.get(email) : undefined) ?? (name ? byName.get(nameKey(name)) ?? byWords.get(wordKey(name)) : undefined);
    out.set(id, { zohoName: name, email: hit?.email ?? null, ainaName: hit?.name ?? null });
  }
  return out;
}

const USER_FIELDS = ["Owner", "Created_By", "Modified_By", "Check_In_By", "Clients_Owner_User"];

/** Rewrite each user lookup of a record to { id, name: the Aina user's email } (else Zoho's own name). */
export function withOwners<T extends Rec>(r: T, map: Map<string, OwnerTarget>): T {
  const out: Rec = { ...r };
  for (const f of USER_FIELDS) {
    const v = out[f];
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const id = zohoId((v as Rec).id);
    const t = map.get(id);
    const own = na((v as Rec).name);
    out[f] = { id, name: t?.email ?? (own || t?.zohoName || "") };
  }
  return out as T;
}

/** The Zoho owners no Aina user matches, with how many records each holds. */
export function unmatchedOwners(records: Rec[], map: Map<string, OwnerTarget>): Array<{ owner: string; rows: number }> {
  const n = new Map<string, number>();
  for (const r of records) {
    const v = r.Owner;
    if (!v || typeof v !== "object") continue;
    const t = map.get(zohoId((v as Rec).id));
    if (t?.email) continue;
    const label = t?.zohoName || na((v as Rec).name) || "(no owner)";
    n.set(label, (n.get(label) ?? 0) + 1);
  }
  return [...n.entries()].map(([owner, rows]) => ({ owner, rows })).sort((a, b) => b.rows - a.rows);
}

// ── leads ────────────────────────────────────────────────────────────────────

/** The record shape `mapLead` (modules.ts) reads. FinFreedom33's Leads carry few fields; every one has a home. */
export function ff33LeadRecord(r: Rec): ZohoRecord {
  const extra = [
    na(r.Sales_Pitch) ? `Sales pitch: ${na(r.Sales_Pitch)}` : "",
    na(r.Mandate_Amount) ? `Mandate amount: ${na(r.Mandate_Amount)}` : "",
    na(r.Mandate_Approve_Date) ? `Mandate approved: ${na(r.Mandate_Approve_Date)}` : "",
    na(r.Country) && !/^india$/i.test(na(r.Country)) ? `Country: ${na(r.Country)}` : "",
  ].filter(Boolean).join("\n");
  return {
    ...r,
    // `Referral` is a lookup to the client who referred the lead.
    Referal_Client_Name: r.Referral,
    Remarks: extra,
    Date: na(r.Date) || r.Created_Time,
  };
}

// ── tasks ────────────────────────────────────────────────────────────────────

const TASK_STATUS: Record<string, MappedTask["status"]> = {
  "not started": "open",
  "in progress": "in_progress",
  "waiting for input": "in_progress",
  "waiting on someone else": "in_progress",
  completed: "completed",
  deferred: "cancelled",
};

/** Where a task's "Related To" (What_Id) points, when it is not a client or lead: a Deal or Case → its client. */
export type TaskContext = { dealClient?: Map<string, string>; caseClient?: Map<string, string> };

export function mapFf33Task(r: Rec, ctx: TaskContext = {}): MappedTask {
  const status = na(r.Status);
  const who = ref(r.Who_Id);
  const what = (r.What_Id && typeof r.What_Id === "object" ? r.What_Id : {}) as Rec;
  const whatId = zohoId(what.id);
  const whatModule = cell(what.module && typeof what.module === "object" ? (what.module as Rec).api_name : what.module) || cell(r.$se_module);
  const p = na(r.Priority).toLowerCase();
  const due = when(r.Due_Date);
  const clientId = who.id || (whatModule === "Deals" ? ctx.dealClient?.get(whatId) ?? "" : whatModule === "Cases" ? ctx.caseClient?.get(whatId) ?? "" : "");
  const mapped = TASK_STATUS[status.toLowerCase()] ?? "open";
  return {
    zohoId: zohoId(r.id),
    number: "",
    title: (na(r.Subject) || "Zoho task").slice(0, 300),
    owner: ref(r.Owner).name,
    assignee: ref(r.Owner).name,
    clientZohoId: clientId,
    clientName: who.name,
    leadZohoId: whatModule === "Leads" ? whatId : "",
    status: mapped,
    statusText: status,
    priority: p === "high" || p === "highest" ? "high" : p === "low" || p === "lowest" ? "low" : "normal",
    department: null,
    start: when(r.Created_Time) ?? due,
    end: (mapped === "completed" ? when(r.Closed_Time) : null) ?? due,
    created: when(r.Created_Time),
    description: na(r.Description).slice(0, 8000) || null,
    remarks: null,
    meta: {
      zohoId: zohoId(r.id),
      zohoTask: `Task ${zohoId(r.id)}`,
      zohoModule: "Tasks",
      zohoStatus: status || undefined,
      ...(whatId && whatModule ? { zohoRelated: `${whatModule}:${whatId}${na(what.name) ? ` ${na(what.name)}` : ""}` } : {}),
    },
  };
}

// ── meetings ─────────────────────────────────────────────────────────────────

/** One Events record → the export-shaped row `mapZohoMeeting` reads (a lead meeting carries the lead as "Related To"). */
export function ff33MeetingRow(r: Rec): Rec {
  const who = ref(r.Who_Id);
  const what = (r.What_Id && typeof r.What_Id === "object" ? r.What_Id : {}) as Rec;
  const notes = [
    na(r.Description),
    na(r.Check_In_Comment) ? `Check-in comment: ${na(r.Check_In_Comment)}` : "",
    na(r.Check_In_Address) ? `Checked in at: ${na(r.Check_In_Address)}` : "",
  ].filter(Boolean).join("\n\n");
  return {
    "Record Id": zohoId(r.id),
    Host: ref(r.Owner).name,
    Title: na(r.Event_Title),
    "Contact Name.id": who.id,
    "Contact Name": who.name,
    "Related To.id": zohoId(what.id),
    "Related To": na(what.name),
    From: na(r.Start_DateTime),
    To: na(r.End_DateTime),
    "All day": r.All_day === true ? "true" : "false",
    "Meeting Status": na(r.Meeting_Status) === "Due" ? "" : na(r.Meeting_Status),
    "Checked In Status": na(r.Check_In_Status) === "PLANNED" ? "" : na(r.Check_In_Status),
    Location: na(r.Venue),
    "Meeting Type": na(r.Meeting_Type),
    Description: notes,
  };
}

// ── risk profiles ────────────────────────────────────────────────────────────

export type Ff33Category = "conservative" | "moderate" | "aggressive" | "very_aggressive";

export const RISK_CATEGORY: Record<string, Ff33Category> = {
  conservative: "conservative",
  moderate: "moderate",
  aggressive: "aggressive",
  "very aggressive": "very_aggressive",
};

const RP_QUESTIONS: Array<[field: string, key: string, question: string]> = [
  ["What_is_your_employment_status", "employment", "Employment status"],
  ["What_is_your_annual_household_income", "income", "Annual household income"],
  ["Overall_time_horizon_for_your_investment", "horizon", "Time horizon for the investment"],
  ["What_is_your_attitude_towards_investment_risk", "attitude", "Attitude towards investment risk"],
  ["What_is_your_Liquid_Net_Worth", "net_worth", "Liquid net worth"],
  ["How_would_you_react_to_a_20_drop_in_your_investme", "reaction", "Reaction to a 20% drop"],
  ["What_is_the_risk_profile_of_other_family_member", "family_risk", "Risk profile of other family members"],
  ["What_have_you_Invested_in_Before_or_Currently1", "invested_in", "What you have invested in"],
  ["Client_Age", "age_band", "Client age"],
];

export type Ff33RiskProfile = {
  zohoId: string;
  clientZohoId: string;
  clientName: string;
  owner: string;
  zohoBand: string;
  category: Ff33Category | null;
  score: number;
  responses: Array<{ key: string; question: string; answer: string; score: number }>;
  signedAt: Date | null;
  note: string;
};

export function mapFf33RiskProfile(r: Rec): Ff33RiskProfile {
  const band = na(r.Risk_Categorisation);
  const answer = (v: unknown) => (Array.isArray(v) ? v.map(na).filter(Boolean).join(", ") : na(v));
  return {
    zohoId: zohoId(r.id),
    clientZohoId: ref(r.Client).id,
    clientName: ref(r.Client).name || na(r.Name),
    owner: ref(r.Owner).name,
    zohoBand: band,
    category: RISK_CATEGORY[band.toLowerCase()] ?? null,
    score: Math.round(num(r.Risk_Assessment_Score)),
    responses: RP_QUESTIONS.filter(([f]) => answer(r[f])).map(([f, k, q]) => ({ key: k, question: q, answer: answer(r[f]), score: 0 })),
    signedAt: when(r.Created_Time),
    note: na(r.Note),
  };
}

// ── cases → service requests ─────────────────────────────────────────────────

export type Ff33Case = {
  zohoId: string;
  ticketNo: string;
  clientZohoId: string;
  clientName: string;
  owner: string;
  subject: string;
  description: string;
  status: "open" | "in_progress" | "waiting_customer" | "resolved" | "closed" | "escalated";
  priority: "low" | "normal" | "high" | "urgent";
  channel: "whatsapp" | "email" | "phone" | "in_person" | "form" | null;
  createdAt: Date | null;
  remarks: string;
};

const CASE_STATUS: Record<string, Ff33Case["status"]> = {
  new: "open",
  open: "open",
  escalated: "escalated",
  "on hold": "waiting_customer",
  closed: "closed",
  resolved: "resolved",
  "in progress": "in_progress",
};

export function mapFf33Case(r: Rec): Ff33Case {
  const status = na(r.Status).toLowerCase();
  const origin = na(r.Case_Origin).toLowerCase();
  const p = na(r.Priority).toLowerCase();
  const num_ = na(r.Case_Number);
  return {
    zohoId: zohoId(r.id),
    ticketNo: `ZC-${num_ || zohoId(r.id).slice(-8)}`,
    clientZohoId: ref(r.Related_To).id,
    clientName: ref(r.Related_To).name,
    owner: ref(r.Owner).name,
    subject: (na(r.Subject) || "Zoho case").slice(0, 300),
    description: [
      na(r.Description),
      na(r.Case_Reason) ? `Reason: ${na(r.Case_Reason)}` : "",
      na(r.Type) ? `Type: ${na(r.Type)}` : "",
      na(r.Product_Name) ? `Product: ${ref(r.Product_Name).name || na(r.Product_Name)}` : "",
      na(r.Internal_Comments) ? `Internal comments: ${na(r.Internal_Comments)}` : "",
      na(r.Solution) ? `Solution: ${na(r.Solution)}` : "",
      na(r.Comments),
    ].filter(Boolean).join("\n"),
    status: CASE_STATUS[status] ?? "open",
    priority: p === "high" ? "high" : p === "low" ? "low" : "normal",
    channel: /email/.test(origin) ? "email" : /phone/.test(origin) ? "phone" : /web|form/.test(origin) ? "form" : null,
    createdAt: when(r.Created_Time),
    remarks: `Zoho case ${num_} (${zohoId(r.id)})${status ? ` · Zoho status: ${na(r.Status)}` : ""}`,
  };
}

// ── feedbacks → closed feedback requests ─────────────────────────────────────

const SATISFACTION: Record<string, number> = { "very satisfied": 5, satisfied: 4, neutral: 3, dissatisfied: 2, "very dissatisfied": 1 };
/** The four satisfaction questions, by the fields Zoho keeps them in (matched by their API name's words). */
const SAT_FIELDS: Array<[test: RegExp, key: string, label: string]> = [
  [/respons/i, "responsiveness", "Responsiveness"],
  [/speed|resolv/i, "speed_of_resolving", "Speed of resolving queries"],
  [/communic/i, "communication", "Communication"],
  [/overall/i, "overall", "Overall satisfaction"],
];
/** The NPS question's field (its API name is cut at 50 characters). */
const NPS_FIELD = /^How_likely_are_you_to_recommend/i;

export type Ff33Feedback = {
  zohoId: string;
  clientZohoId: string;
  clientName: string;
  owner: string;
  email: string;
  mobile: string;
  at: Date | null;
  nps: number | null;
  comment: string;
  answers: Array<{ key: string; label: string; score: number }>;
  rmName: string;
};

export function mapFf33Feedback(r: Rec): Ff33Feedback {
  const keys = Object.keys(r);
  const npsKey = keys.find((k) => NPS_FIELD.test(k));
  const npsRaw = npsKey ? na(r[npsKey]) : "";
  const nps = npsRaw !== "" && Number.isFinite(Number(npsRaw)) ? Math.max(0, Math.min(10, Math.round(Number(npsRaw)))) : null;
  const answers: Ff33Feedback["answers"] = [];
  for (const k of keys) {
    const v = SATISFACTION[na(r[k]).toLowerCase()];
    if (v === undefined) continue;
    const def = SAT_FIELDS.find(([re]) => re.test(k));
    if (def) answers.push({ key: def[1], label: def[2], score: v });
  }
  return {
    zohoId: zohoId(r.id),
    clientZohoId: ref(r.Client_Name).id,
    clientName: ref(r.Client_Name).name || na(r.Name),
    owner: ref(r.Owner).name,
    email: na(r.Client_Email),
    mobile: na(r.Mobile),
    at: when(r.Feedback_Date) ?? when(r.Created_Time),
    nps,
    comment: na(r.Additional_Comments_Suggestions),
    answers,
    rmName: ref(r.RM_Name).name || na(r.RM_Name),
  };
}

// ── folios ───────────────────────────────────────────────────────────────────

export type Ff33Folio = {
  zohoId: string;
  folioNumber: string;
  clientZohoId: string;
  clientName: string;
  schemeName: string;
  amc: string;
  snapshot: Rec;
};

/** An RTA Folios record. Zoho's units and values go to a snapshot, NEVER into the folio's schemes: Aina's AUM is units × NAV from the registrar. */
export function mapFf33Folio(r: Rec): Ff33Folio {
  const scheme = ref(r.Scheme_Name).name;
  return {
    zohoId: zohoId(r.id),
    folioNumber: na(r.Name),
    clientZohoId: ref(r.Client_Name).id,
    clientName: ref(r.Client_Name).name,
    schemeName: scheme,
    amc: scheme.split(/\s+/).slice(0, 2).join(" "),
    snapshot: Object.fromEntries(
      Object.entries({
        source: "zoho",
        scheme,
        units: r.Units,
        currentValue: r.Current_Value,
        currentCost: r.Current_Cost,
        unrealisedCagr: r.Unrealised_CAGR,
        profitAndLoss: r.Profit_N_Loss,
        realisedCagr: r.Realised_CAGR,
        lastTransactionDate: isoDate(r.Last_Trxn_Date) ?? undefined,
        folioStartDate: isoDate(r.Folio_Start_Date) ?? undefined,
        recommendation: r.Recommendation,
        riskSuitability: r.Risk_Suitability,
        folioType: r.Folio_Type,
        sipAmount: r.SIP_Amount,
      }).filter(([, v]) => v !== null && v !== undefined && v !== ""),
    ),
  };
}
