/**
 * Aina record → We Care Freedom Wealth's own Zoho record (2026-12-10). The
 * mirror image of the Zoho importers (lib/imports/zoho/*): every field goes
 * back to the Zoho field it came from, in Zoho's own picklist wording (the
 * labels people see — Zoho's API reads and writes those, "Call Done", not
 * "Attempted to Contact").
 *
 * Each mapper returns the full payload for a CREATE. For an UPDATE the engine
 * reads the Zoho record first and sends only the fields whose value differs
 * (values.ts `sameValue`, or the field's own `same` test below, which asks the
 * question in Aina's terms: "would importing Zoho's value give what Aina has?"
 * — so Zoho's "Moderately Conservative" is not overwritten by Aina's
 * "Conservative"). `createOnly` fields go out on a create and never again:
 * text the importer combined (notes, remarks), where sending Aina's combined
 * text back would rewrite the Zoho field.
 *
 * Nothing is ever blanked: an empty Aina value is simply not sent.
 *
 * Pure; tested in tests/zoho-writeback.test.ts.
 */
import { zohoCallResult } from "@/lib/activities/call-fields";
import { isFinancialTask, stepShown, workStatusLabel, workStatusOf, workStatusPicked } from "@/lib/tasks/work-status";
import { LEAD_STAGE, RISK_BAND, TASK_STATUS, leadSource } from "@/lib/imports/zoho/modules";
import { reviewFrequencyFromZoho } from "@/lib/imports/zoho/contacts";
import { classifyAssetClass } from "@/lib/business/asset-class";
import { REQUEST_TYPE_BY_KEY, categoryOfType } from "@/lib/tasks/request-types";
import type { ZohoRecord } from "./api";
import { isBlank, longText, mmss, norm, pick, splitName, text, zDate, zDateTime, zNum } from "./values";
import { COB_TYPE } from "@/lib/business/zoho-types";
import { BUSINESS_TYPE_LABEL, type EntryBusinessType } from "@/lib/business/entry-options";

export type MapCtx = {
  /** Aina user → Zoho user id (by email, then name). */
  user: (crmUserId?: string | null) => string | undefined;
  /** Aina client → its Zoho Contact id, when it has one. */
  contact: (investorId?: string | null) => string | undefined;
  /** Aina lead → its Zoho Lead id, when it has one. */
  lead: (leadId?: string | null) => string | undefined;
  /** Scheme names (first that Zoho's Scheme_List knows wins) → Scheme_List id. */
  scheme: (names: Array<string | null | undefined>) => string | undefined;
};

export type Same = (theirs: ZohoRecord, ours: unknown) => boolean;
export type Mapped =
  | { data: ZohoRecord; createOnly?: string[]; same?: Record<string, Same>; subforms?: Record<string, ZohoRecord[]>; waitFor?: undefined; skip?: undefined }
  | { skip: string; data?: undefined; waitFor?: undefined }
  | { waitFor: string; data?: undefined; skip?: undefined };

const ref = (id: string | undefined) => (id ? { id } : undefined);

/** Drop undefined / blank values: the write-back never blanks a Zoho field. */
export function compact(o: ZohoRecord): ZohoRecord {
  const out: ZohoRecord = {};
  for (const [k, v] of Object.entries(o)) if (!isBlank(v)) out[k] = v;
  return out;
}

// ── Zoho's picklists, as their labels read (zoho-fields metadata, 2026-12-10) ──

export const SALUTATIONS = ["Mr.", "Mrs.", "Ms.", "Dr.", "Prof."];
export const CONTACT_SOURCES = [
  "Employee Referral", "SELF", "FHP", "BNI", "Family Member", "Rotary Club", "Lions Club", "JBN", "JCI", "Seminar",
  "Office Visit", "Partner", "Client Referrals", "Facebook Leads", "Google Leads", "Advertisement", "Chat", "VBN",
  "Existing Client", "WhatsApp - We Care Freedom Wealth Private Limited",
];
export const LEAD_SOURCES = [
  "Family Member", "JBN", "JCI", "Lion's Club", "Self", "VBN", "Advertisement", "BNI", "Chat", "Client Referrals", "FHP",
  "Partner", "Seminar", "Website", "WhatsApp - We Care Freedom Wealth Private Limited",
];
export const REQUEST_FOR = [
  "Account Statement", "Account Transfer Cum Closure Request", "Addition-Deletion", "Address Change",
  "Authorisation to Place Instructions (API)", "Bank Details Change", "Bank Details Change & Add", "Broker Code Change", "BSDA",
  "Business Sheet", "CAN", "CDSL Login (Off market Stock Transfer)", "Check List", "Cheque", "Cheque Revalidation", "Claim",
  "CMS Cheque Deposit", "Complaint", "Courier Details", "Daily Business", "Daily work", "Daily Workbook", "Declaration",
  "Dividend Claim", "Documents", "Dormant Account Activation", "DP Holding Statement", "E-Mandate - MFU", "E-Mandate - NSE", "ECS",
  "Email Change", "Endorsement", "Equity Purchase", "Equity Redemption", "Excel sheet",
  "Family Declaration (One Mo & Email id in all family member)", "File", "Flex Fortnightly STP", "Flex weekly STP",
  "Folio Consolidation", "FY & CG Report", "HUF Demat A/c Open", "IPO", "KYC & KRA", "Ledger Report", "Life Insurance",
  "Liquid Purchase", "Liquid Redemption", "Liquid to Equity Purchase", "Loss Data", "Meeting Data", "MF Entry check (Website)",
  "MINOR TO MAJOR.", "Mobile Application", "Mobile Change", "Monthly data", "Name Change", "New Business", "Nomination",
  "Nominee Change", "Nominee Update", "Normal Fortnightly STP", "Normal weekly STP", "Not ECS", "NRE/NRO A/c Open",
  "Off Market Stock Transfer DIS Slip", "Online Account Closure", "Other", "Outside Investment Details", "Outside Redemption",
  "Outside SIP Stop", "Outside STP", "Outside Switch", "Outside SWP", "P & L Report", "Pan & Adhar Linking", "Payment Done",
  "Payment Link", "Physical Demat A/c Open", "physical kyc", "Physical Mandate", "Physical Share Dematerialization (DEMAT)",
  "Policy Issued", "Policy Send", "Process", "Purchase", "Quotation", "Redemption", "Reminder", "Renewal Business",
  "Renewal Notice", "Renewal Target", "Segment Activation", "SIF", "SIF Redemption", "SIP", "SIP Pause", "SIP Rejection Purchase",
  "SIP Stop", "STP", "STP stop", "Swapp Mandate", "Switch", "SWP", "SWP stop", "Target", "Tax Status Change",
  "Trading & Demat A/c Open", "Transaction Statement", "Transfer of Unit", "Transmission", "Transmission Case (Death)", "UCC/IIN",
  "Unlisted Share Product", "Valuation Report", "Video KYC", "Wealth Elite/Redvision", "Website", "Weekly data", "Zoho CRM",
  "Zoho Entry",
];
export const TRANSACT_THROUGH = ["MFU", "NSE", "CAMS", "KARVY", "AMC"];

/** Aina's lead stage → Zoho's Lead Status (as it reads). A stage with no Zoho twin is not sent. */
export const STAGE_TO_ZOHO: Record<string, string> = {
  contacted: "Call Done",
  call_done: "Call Done",
  meeting_done: "Meeting Done",
  docs_requested: "Documents Pending",
  request_documents: "Documents Pending",
  documents_pending: "Documents Pending",
  docs_received: "Document Collected",
  documents_received: "Document Collected",
  kyc_pending: "KYC Pending",
  modify_kyc: "KYC Pending",
  online_kyc: "KYC In Process",
  kyc_registered: "KYC In Process",
  physical_kyc: "Physical KYC in Process",
  kyc_validated: "KYC Done",
  ucc_create: "IIN Created",
  ucc_activated: "IIN Activated",
  mandate_create: "Mandate Created",
  mandate_activated: "Mandate Activated",
  mandate_reject: "Mandate Rejected",
  mandate_rejected: "Mandate Rejected",
  make_transaction: "Ready For Transaction",
  transaction_successful: "Transact",
  won_lead: "Won Lead",
  converted: "Won Lead",
  not_qualified: "Not Qualified",
  not_interested: "Not Qualified",
  lost: "Not Qualified",
  call_not_connected: "Call Not Connected",
  call_back_later: "Call Back Later",
  proposal_drafted: "Work On the Quote",
  proposal_shared: "Quote Share to Client",
  proposal_approved: "Approved By Client",
};

const SOURCE_BUCKET_TO_ZOHO: Record<string, { contact: string; lead: string }> = {
  referral: { contact: "Client Referrals", lead: "Client Referrals" },
  website: { contact: "Google Leads", lead: "Website" },
  seminar: { contact: "Seminar", lead: "Seminar" },
  existing_client: { contact: "Existing Client", lead: "Client Referrals" },
};

const RISK_TO_ZOHO: Record<string, string> = {
  conservative: "Conservative",
  moderate: "Moderate",
  aggressive: "Aggressive",
  very_aggressive: "Aggressive",
};
/** Zoho's band read the importer's way (rounded down), compared with Aina's category. */
const sameRisk: Same = (t, ours) => {
  const z = RISK_BAND[norm(t.Risk_Profile ?? t.Risk_Assignments)];
  const o = ours === "very_aggressive" ? "aggressive" : ours;
  return !!z && z === o;
};

const VALID_PAN = /^[A-Z]{5}\d{4}[A-Z]$/;

/** The person's name as Zoho holds it vs Aina's, ignoring how it is split. */
function nameSame(full: string): Same {
  return (t) => norm(t.Full_Name ?? [t.First_Name, t.Last_Name].filter(Boolean).join(" ")) === norm(full);
}

// ── Contacts (clients) ───────────────────────────────────────────────────

export type ClientRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  dob: string | null;
  pan: string | null;
  address: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string } | null;
  occupation: string | null;
  employer_name: string | null;
  onboarded_at: string | Date | null;
  client_category: string | null;
  risk_profile: string | null;
  review_frequency: string | null;
  rm_id: string | null;
  notes: string | null;
  custom_fields: Record<string, unknown> | null;
  nominee_name: string | null;
  nominee_relation: string | null;
  nominee_dob: string | null;
  family_head_id: string | null;
  is_family_head: boolean | null;
  referred_by_investor_id: string | null;
};

const PRODUCT_FIELDS: Array<[customKey: string, zohoField: string]> = [
  ["cf_zoho_pms", "PMS"],
  ["cf_zoho_demat_account", "Demat_Account"],
  ["cf_zoho_sip", "SIP"],
  ["cf_zoho_lumpsum", "Lumpsum"],
  ["cf_zoho_life_insurance", "Life_Insurance"],
  ["cf_zoho_ulip", "ULIP"],
  ["cf_zoho_health_insurance", "Health_Insurance"],
  ["cf_zoho_super_top_up", "Super_Top_Up"],
  ["cf_zoho_critical_illness", "Critical_Insurance"],
  ["cf_zoho_personal_accident", "Personal_Accident"],
  ["cf_zoho_vehicle_insurance", "Vehicle_Insurance"],
  ["cf_zoho_travel_insurance", "Travel_Insurance"],
  ["cf_zoho_corporate_insurance", "Corporate_Insurance"],
];

const REVIEW_TO_ZOHO: Record<string, string> = { quarterly: "Quaterly", half_yearly: "Half Yearly", annual: "Yearly" };
const sameReview: Same = (t, ours) => {
  const s = norm(t.Review_Type);
  if (ours === "quarterly") return s.startsWith("qua");
  return reviewFrequencyFromZoho(String(t.Review_Type ?? "")) === ours;
};

export function mapClient(r: ClientRow, ctx: MapCtx): Mapped {
  if (!r.name?.trim()) return { skip: "No name" };
  const cf = r.custom_fields ?? {};
  const a = r.address ?? {};
  const pan = r.pan && VALID_PAN.test(r.pan) ? r.pan : undefined;
  const products: ZohoRecord = {};
  for (const [k, f] of PRODUCT_FIELDS) if (cf[k] === true || cf[k] === "true") products[f] = "Yes";
  const source = pick(CONTACT_SOURCES, cf.cf_zoho_lead_source);
  const familyHead = r.family_head_id && r.family_head_id !== r.id ? ctx.contact(r.family_head_id) : undefined;
  return {
    data: compact({
      Salutation: pick(SALUTATIONS, cf.cf_zoho_salutation),
      ...splitName(r.name),
      Email: text(r.email, 100),
      Mobile: text(r.phone, 30),
      Date_of_Birth: zDate(r.dob),
      Pan_Card_No: pan,
      Mailing_Street: text([a.line1, a.line2].filter(Boolean).join(", ")),
      Mailing_City: text(a.city, 100),
      Mailing_State: text(a.state, 100),
      Mailing_Zip: text(a.pincode, 30),
      Mailing_Country: text(a.country, 100),
      Profession: text(r.occupation),
      Company_Name: text(r.employer_name),
      Date_of_Onboarding: zDate(r.onboarded_at),
      Client_Category: pick(["A", "B", "C", "D"], r.client_category),
      Risk_Profile: r.risk_profile ? RISK_TO_ZOHO[r.risk_profile] : undefined,
      Review_Type: r.review_frequency ? REVIEW_TO_ZOHO[r.review_frequency] : undefined,
      Lead_Source: source,
      Family_or_Individual: r.is_family_head ? "Family Head" : r.family_head_id ? "Family Member" : "Individual",
      Family_Owner: ref(familyHead),
      Referal_Client_Name: ref(ctx.contact(r.referred_by_investor_id)),
      Nominee_Details: text(r.nominee_name),
      Nominee_Relation: text(r.nominee_relation),
      Nominee_Date_of_Birth: zDate(r.nominee_dob),
      Description: longText(r.notes),
      Owner: ref(ctx.user(r.rm_id)),
      ...products,
    }),
    createOnly: ["Description", "Family_or_Individual", "Salutation"],
    same: {
      First_Name: nameSame(r.name),
      Last_Name: nameSame(r.name),
      Risk_Profile: (t) => sameRisk(t, r.risk_profile),
      Review_Type: (t) => sameReview(t, r.review_frequency),
    },
  };
}

// ── Leads ────────────────────────────────────────────────────────────────

export type LeadRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  pincode: string | null;
  source: string | null;
  stage: string;
  owner_id: string | null;
  next_follow_up_at: string | Date | null;
  notes: string | null;
  custom_fields: Record<string, unknown> | null;
  referred_by_investor_id: string | null;
  interest_products: string[] | null;
};

export function sameStage(theirs: unknown, ours: string): boolean {
  const z = LEAD_STAGE[norm(theirs)] ?? "new";
  if (z === ours) return true;
  const want = STAGE_TO_ZOHO[ours];
  return !!want && norm(want) === norm(theirs);
}

export function mapLead(r: LeadRow, ctx: MapCtx): Mapped {
  if (!r.name?.trim()) return { skip: "No name" };
  const cf = r.custom_fields ?? {};
  const source = pick(LEAD_SOURCES, cf.cf_zoho_lead_source) ?? (r.source ? SOURCE_BUCKET_TO_ZOHO[r.source]?.lead : undefined);
  const expected = (r.interest_products ?? []).some((p) => p === "sip" || p === "lumpsum") ? ["Mutual Fund"] : undefined;
  return {
    data: compact({
      ...splitName(r.name),
      Email: text(r.email, 100),
      Mobile: text(r.phone, 30),
      City: text(r.city, 100),
      Zip_Code: text(r.pincode, 30),
      Lead_Source: source,
      Lead_Status: STAGE_TO_ZOHO[r.stage],
      Follow_Up_Date: zDate(r.next_follow_up_at),
      Referal_Client_Name: ref(ctx.contact(r.referred_by_investor_id)),
      Expected_Business: expected,
      Description: longText(r.notes),
      Owner: ref(ctx.user(r.owner_id)),
    }),
    createOnly: ["Description", "Expected_Business"],
    same: {
      First_Name: nameSame(r.name),
      Last_Name: nameSame(r.name),
      Lead_Status: (t) => sameStage(t.Lead_Status, r.stage),
      // Zoho's source read the importer's way: only a different bucket is a change.
      Lead_Source: (t) => !r.source || leadSource(String(t.Lead_Source ?? "")) === r.source || norm(t.Lead_Source) === norm(source),
    },
  };
}

// ── Meetings → Events ────────────────────────────────────────────────────

export type MeetingRow = {
  id: string;
  subject: string | null;
  meeting_type: string;
  category: string;
  meeting_date: string | Date;
  duration_minutes: string | number | null;
  meeting_mode: string;
  location_or_link: string | null;
  status: string;
  discussion_points: string | null;
  rm_id: string | null;
  investor_id: string | null;
  lead_id: string | null;
  with_name: string | null;
  client_name: string | null;
};

const VENUE: Record<string, string> = { office: "In-office", client_place: "Client location", online: "Online", phone: "Online" };
const MEETING_STATUS: Record<string, string> = {
  scheduled: "Scheduled",
  confirmed: "Scheduled",
  in_progress: "Scheduled",
  rescheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "Cancelled",
};
const humanType = (t: string) => t.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function mapMeeting(r: MeetingRow, ctx: MapCtx): Mapped {
  const start = new Date(r.meeting_date);
  if (Number.isNaN(start.getTime())) return { skip: "No meeting date" };
  const mins = Math.max(5, Math.min(12 * 60, Number(r.duration_minutes) || 30));
  const who = ctx.contact(r.investor_id);
  const lead = r.investor_id ? undefined : ctx.lead(r.lead_id);
  if (r.investor_id && !who) return { waitFor: "The client is not in Zoho yet" };
  if (!r.investor_id && r.lead_id && !lead) return { waitFor: "The lead is not in Zoho yet" };
  const withWhom = r.client_name || r.with_name || "";
  return {
    data: compact({
      Event_Title: text(r.subject || [humanType(r.meeting_type), withWhom].filter(Boolean).join(" — ")),
      Start_DateTime: zDateTime(start),
      End_DateTime: zDateTime(new Date(start.getTime() + mins * 60_000)),
      Meeting_Venue__s: VENUE[r.meeting_mode] ?? "In-office",
      Venue: text(r.location_or_link),
      Who_Id: ref(who),
      ...(lead ? { What_Id: { id: lead }, $se_module: "Leads" } : {}),
      Meeting_Type: r.category === "new" ? "New" : "Existing",
      Meeting_Status: MEETING_STATUS[r.status],
      Description: longText(r.discussion_points),
      Owner: ref(ctx.user(r.rm_id)),
    }),
    createOnly: ["Venue", "$se_module", ...(r.subject ? [] : ["Event_Title"])],
    same: {
      Meeting_Venue__s: (t) => {
        const v = norm(t.Meeting_Venue__s);
        return v === norm(VENUE[r.meeting_mode]) || (v === "online" && (r.meeting_mode === "online" || r.meeting_mode === "phone"));
      },
      Meeting_Status: (t) => {
        const z = norm(t.Meeting_Status);
        const want = norm(MEETING_STATUS[r.status]);
        return z === want || (want === "scheduled" && (z === "" || z === "pending")) || (want === "cancelled" && z === "cancel");
      },
    },
  };
}

// ── Tasks → Query Tracker ("Task Tracker") ───────────────────────────────

export type TaskRow = {
  id: string;
  title: string;
  /** tasks.type — the request's key (lib/tasks/request-types.ts). */
  type?: string | null;
  description: string | null;
  remarks: string | null;
  priority: string;
  status: string;
  department: string | null;
  assignee_id: string | null;
  created_by_id: string | null;
  started_at: string | Date | null;
  due_at: string | Date | null;
  created_at: string | Date;
  investor_id: string | null;
  lead_id: string | null;
  meta: Record<string, any> | null;
};

const TASK_TO_ZOHO: Record<string, string> = {
  open: "Started",
  in_progress: "In Process",
  blocked: "In Process",
  completed: "Completed",
  cancelled: "Not Solved",
};
const PRIORITY_TO_ZOHO: Record<string, string> = { low: "Low", normal: "Medium", high: "High", urgent: "High" };
const DEPT_TO_ZOHO: Record<string, string> = {
  operations: "Financial",
  back_office: "Non Financial",
  support: "IT Team",
  other: "Daily work",
};

/** Aina's request → the Request For the firm picks for the same work (its own counts, Sep–Dec 2026). */
const REQUEST_TO_ZOHO: Record<string, string> = {
  sip_registration: "SIP",
  sip_modification: "SIP",
  // Zoho's list has no Daily SIP of its own.
  fn_daily_sip: "SIP",
  sip_stop: "SIP Stop",
  switch: "Switch",
  stp: "STP",
  swp: "SWP",
  sip_rejection_followup: "SIP Rejection Purchase",
  nominee_update: "Nominee Update",
  bank_change: "Bank Details Change",
  contact_change: "Address Change",
  folio_consolidation: "Folio Consolidation",
  account_statement: "Account Statement",
  onboarding: "UCC/IIN",
  minor_to_major: "MINOR TO MAJOR.",
  // A firm's own requests go by their label (lineRequest); these two are spelt differently in Zoho.
  nf_pan_aadhaar: "Pan & Adhar Linking",
  nf_physical_kyc: "physical kyc",
  service_other: "Other",
  transmission: "Transmission",
  arn_change: "Broker Code Change",
  ins_quote: "Quotation",
  ins_endorsement: "Endorsement",
  ins_claim_intimation: "Claim",
  ins_claim_followup: "Claim",
  ins_pre_post_claim: "Claim",
};
const MANDATES = ["mandate", "mandate_create", "mandate_renewal"];

type RequestLike = { requestKey?: string; schemeName?: string; assetCategory?: string; mode?: string };
const requestLines = (r: Pick<TaskRow, "type" | "meta">): RequestLike[] => {
  const q = r.meta?.request ?? {};
  const rows: RequestLike[] = Array.isArray(q.lines) && q.lines.length ? q.lines : Array.isArray(q.rows) && q.rows.length ? q.rows : [{}];
  return rows.map((l) => ({ ...l, requestKey: l.requestKey ?? r.type ?? undefined, mode: l.mode ?? r.meta?.boChannel }));
};

/** One row's Request For. Undefined where Aina does not know which of Zoho's values it is — never a guess. */
function lineRequest(l: RequestLike): string | undefined {
  const k = l.requestKey ?? "";
  if (k === "purchase" || k === "additional_purchase" || k === "redemption") {
    if (!l.schemeName && !l.assetCategory) return undefined;
    // The firm has two kinds: Liquid, and Equity for every other scheme (as Type_C on the transaction).
    return `${classifyAssetClass(l.assetCategory, l.schemeName) === "liquid" ? "Liquid" : "Equity"} ${k === "redemption" ? "Redemption" : "Purchase"}`;
  }
  if (k === "kyc_renewal") return l.mode === "physical" ? "physical kyc" : "KYC & KRA";
  // An e-mandate is "- NSE" or "- MFU" in Zoho, which Aina does not ask.
  if (MANDATES.includes(k)) return l.mode === "offline" || l.mode === "physical" ? "Physical Mandate" : undefined;
  const own = REQUEST_TYPE_BY_KEY[k];
  return REQUEST_TO_ZOHO[k] ?? (own?.own ? pick(REQUEST_FOR, own.label) : undefined);
}

/**
 * The request a task is for, in Zoho's Request For list: the value it was
 * imported with, else the one for the request chosen in Aina (when all its rows
 * agree), else the title or its first part.
 */
export function requestFor(r: Pick<TaskRow, "title" | "meta" | "type">): string | undefined {
  const fromLines = [...new Set(requestLines(r).map(lineRequest))];
  return (
    pick(REQUEST_FOR, r.meta?.zohoRequest) ??
    (fromLines.length === 1 ? pick(REQUEST_FOR, fromLines[0]) : undefined) ??
    pick(REQUEST_FOR, r.title) ??
    pick(REQUEST_FOR, String(r.title ?? "").split(/\s+[—–-]\s+/)[0])
  );
}

/** Zoho's Type of Request for a task made in Aina. The firm files mandates as Non Financial. */
function requestTypeOf(r: TaskRow): string | undefined {
  if (requestLines(r).every((l) => MANDATES.includes(l.requestKey ?? ""))) return "Non Financial";
  const c = categoryOfType(r.type);
  if (c !== "general") return { financial: "Financial", non_financial: "Non Financial", insurance: "Insurance Team", equity: "Equity Team" }[c];
  return r.department ? DEPT_TO_ZOHO[r.department] : undefined;
}

export function mapTask(r: TaskRow, ctx: MapCtx): Mapped {
  // Zoho's Status is the task's work step (lib/tasks/work-status): the one picked
  // in Aina, else Zoho's own word while it still agrees, else the status's word —
  // which is exactly TASK_TO_ZOHO for a task with no step.
  // A task that is not Financial shows a step only while its status is the step's own.
  const financial = isFinancialTask(r);
  const shown = financial ? null : stepShown(r);
  const stepLabel = workStatusLabel(financial ? workStatusOf(r) : shown ?? workStatusOf({ status: r.status }));
  const stepPicked = financial ? workStatusPicked(r) : shown !== null && (r.meta as Record<string, unknown> | null)?.workStatus === shown;
  if (r.investor_id && !ctx.contact(r.investor_id)) return { waitFor: "The client is not in Zoho yet" };
  if (!r.investor_id && r.lead_id && !ctx.lead(r.lead_id)) return { waitFor: "The lead is not in Zoho yet" };
  const m = r.meta ?? {};
  const status = r.status === "blocked" ? "in_progress" : r.status;
  const req = requestFor(r);
  // An imported title is "<Request For> — <Task Subject>"; the subject is the rest.
  const rest = req && r.title.startsWith(req) ? r.title.slice(req.length) : "";
  const subject = /^\s*[—–-]\s*\S/.test(rest) ? rest.replace(/^\s*[—–-]\s*/, "") : r.title;
  return {
    data: compact({
      Task_Subject: text(subject),
      Request_For: req,
      Type_of_Request: pick(["Financial", "Non Financial", "Equity Team", "Daily work", "Insurance Team", "IT Team"], m.zohoType) ?? requestTypeOf(r),
      Status: stepLabel,
      Priority: PRIORITY_TO_ZOHO[r.priority],
      Client_Name: ref(ctx.contact(r.investor_id)),
      Lead: ref(r.investor_id ? undefined : ctx.lead(r.lead_id)),
      Assign_To: ref(ctx.user(r.assignee_id)),
      Owner: ref(ctx.user(r.created_by_id)),
      Start_From: zDateTime(r.started_at ?? r.created_at),
      End_From: zDateTime(r.due_at),
      Write_Note: longText(r.description),
      Reason: longText(r.remarks),
      Transact_Through: pick(TRANSACT_THROUGH, m.transactThrough),
      EUIN_No: text(m.euin),
    }),
    createOnly: ["Request_For", "Type_of_Request", "Start_From", "Transact_Through", "EUIN_No"],
    same: {
      Task_Subject: (t) => norm(r.title) === norm([t.Request_For, t.Task_Subject].filter(Boolean).join(" — ")) || norm(t.Task_Subject) === norm(subject) || norm(t.Task_Subject) === norm(r.title),
      // A step picked in Aina must read the same word in Zoho ("Not Solved" is not
      // "Rejected", though both close the task); otherwise the status decides.
      Status: (t) => stepPicked
        ? norm(t.Status) === norm(stepLabel)
        : (TASK_STATUS[norm(t.Status)] ?? "open") === status || norm(t.Status) === norm(TASK_TO_ZOHO[status]),
      Priority: (t) => {
        const z = norm(t.Priority);
        const want = r.priority === "urgent" ? "high" : r.priority;
        return (z === "high" ? "high" : z === "low" ? "low" : "normal") === want;
      },
      // The importer joined Write Note and Remarks into the description.
      Write_Note: (t) => norm(r.description) === norm([t.Write_Note, t.Remarks].filter(Boolean).join("\n\n")) || norm(r.description) === norm(t.Write_Note),
      // … and "<status>: <reason>" into the remarks.
      Reason: (t) => {
        const reason = [t.Reason, t.If_Not_Solved_Type_a_Reason].filter(Boolean).join(" · ");
        return norm(r.remarks) === norm(t.Status ? `${t.Status}: ${reason}` : reason) || norm(r.remarks) === norm(reason) || norm(r.remarks) === norm(t.Reason);
      },
    },
  };
}

// ── Calls ────────────────────────────────────────────────────────────────

export type CallRow = {
  id: string;
  subject: string | null;
  notes: string | null;
  direction: string | null;
  status: string | null;
  /** The client's response (lib/activities/call-fields); absent on rows read before 0365. */
  result?: string | null;
  occurred_at: string | Date;
  duration_sec: number | null;
  owner_user_id: string | null;
  subject_type: string;
  subject_id: string;
};

export function mapCall(r: CallRow, ctx: MapCtx): Mapped {
  const who = r.subject_type === "investor" ? ctx.contact(r.subject_id) : undefined;
  const lead = r.subject_type === "lead" ? ctx.lead(r.subject_id) : undefined;
  if (r.subject_type === "investor" && !who) return { waitFor: "The client is not in Zoho yet" };
  if (r.subject_type === "lead" && !lead) return { waitFor: "The lead is not in Zoho yet" };
  if (r.subject_type !== "investor" && r.subject_type !== "lead") return { skip: "Not a client's or lead's call" };
  const missed = r.status === "no_answer" && r.direction === "inbound";
  return {
    data: compact({
      Subject: text(r.subject) ?? "Call",
      Call_Type: missed ? "Missed" : r.direction === "inbound" ? "Inbound" : "Outbound",
      Call_Start_Time: zDateTime(r.occurred_at),
      // Zoho refuses a zero-length inbound / outbound call; one logged with no length goes as one second.
      Call_Duration: mmss(missed ? r.duration_sec : Math.max(1, Number(r.duration_sec) || 0)),
      Description: longText(r.notes),
      Call_Result: zohoCallResult({ status: r.status, result: r.result ?? null }) ?? undefined,
      Who_Id: ref(who),
      ...(lead ? { What_Id: { id: lead }, $se_module: "Leads" } : {}),
      Owner: ref(ctx.user(r.owner_user_id)),
    }),
    createOnly: ["$se_module", "Call_Duration"],
  };
}

// ── Business entries → MF Transaction (+ its two subforms) ───────────────

export type EntryRow = {
  id: string;
  product_type: string;
  platform: string | null;
  cheque_no: string | null;
  transaction_type?: string | null;
  business_type?: string | null;
  associate_name?: string | null;
  business_date: string;
  rm_id: string | null;
  investor_id: string | null;
  notes: string | null;
  status: string;
};
export type EntryLineRow = {
  entry_id: string;
  product_type: string;
  scheme_name: string;
  from_scheme_name: string | null;
  txn_type: string;
  type_label: string | null;
  source_type: string | null;
  source_kind: string | null;
  amount: string | number;
  asset_class: string | null;
  from_asset_class: string | null;
  frequency: string | null;
  sip_date: string | null;
  notes: string | null;
  rta_status: string | null;
  sort_order: number;
};

/** The Zoho scheme name an imported line kept in its notes ("Zoho: <name>"), when it was re-mapped. */
function zohoSchemeName(notes: string | null): string | undefined {
  const m = /(?:^|·\s*)Zoho:\s*([^·]+)/.exec(notes ?? "");
  return m ? m[1].trim() : undefined;
}

function lineStatus(l: EntryLineRow): string {
  if (/\(rejected\)/i.test(l.type_label ?? "") || l.rta_status === "rejected") return "Rejected";
  if (l.rta_status === "confirmed") return "Completed";
  return "Pending";
}

export type MftSub = { sip: ZohoRecord[]; purchase: ZohoRecord[]; unresolved: string[] };

/** The lines of one MF Transaction → its two Zoho subforms. */
export function mftSubforms(lines: EntryLineRow[], ctx: MapCtx, businessType?: string | null): MftSub {
  // The Business Type picked on the entry wins over what its lines say.
  const picked = businessType ? BUSINESS_TYPE_LABEL[businessType as EntryBusinessType] : undefined;
  const out: MftSub = { sip: [], purchase: [], unresolved: [] };
  const scheme = (name: string | null, notes: string | null) => {
    if (!name) return undefined;
    const id = ctx.scheme([zohoSchemeName(notes), name]);
    if (!id) out.unresolved.push(name);
    return ref(id);
  };
  for (const l of [...lines].sort((a, b) => a.sort_order - b.sort_order)) {
    const amt = zNum(l.amount) ?? 0;
    const label = (l.type_label ?? "").replace(/\s*\(rejected\)\s*$/i, "");
    const product = l.product_type;
    if (product === "mutual_fund" && (l.txn_type === "sip" || l.txn_type === "sip_topup" || l.txn_type === "sip_stop" || /^sip pause$/i.test(label))) {
      const pause = /^sip pause$/i.test(label);
      const stop = l.txn_type === "sip_stop";
      const type = pause ? "SIP Pause" : stop ? (/auto/i.test(label) ? "SIP Auto Stop" : "SIP Stop") : /daily/i.test(label) ? "Daily SIP" : "SIP";
      out.sip.push(compact({
        Scheme_Name: scheme(l.scheme_name, l.notes),
        Type_SIP: type,
        SIP_Amount_C: stop || pause ? undefined : amt,
        SIP_Stop_Amount: stop || pause ? amt : undefined,
        Auto_Dabit_Date: l.sip_date && /^\d{1,2}$/.test(l.sip_date) ? Number(l.sip_date) : undefined,
        Status1: lineStatus(l),
      }));
      continue;
    }
    const redemption = l.txn_type === "redemption" || l.txn_type === "swp";
    const kind =
      product === "sif" ? (redemption ? "SIF Redemption" : "SIF")
      : product === "pms" ? "PMS"
      : product === "aif" ? "AIF"
      : label === COB_TYPE.label ? "Broker Code Change in Our Code"
      : pick(["Broker Code Change in Our Code", "Red. Done by Client", "Switch In Our Code", "Transfer Out from Our Code"], l.source_kind) ??
        (redemption ? "Redemption" : "Purchase");
    const liquidToEquity = l.from_asset_class === "liquid" && l.asset_class === "equity";
    const typeC = liquidToEquity ? "Liquid to Equity" : l.asset_class === "liquid" ? "Liquid" : l.asset_class === "equity" ? "Equity" : undefined;
    const transfer = l.txn_type === "stp" || l.txn_type === "switch";
    const options =
      l.txn_type === "swp" ? "SWP"
      : l.txn_type === "switch" ? "Switch"
      : l.txn_type === "stp"
        ? /flex/i.test(label) ? (l.frequency === "weekly" ? "Flex STP- Weekly" : "Flex STP- Monthly")
          : l.frequency === "weekly" ? "Normal STP - Weekly" : "Normal STP - Monthly"
        : undefined;
    const fromName = transfer ? l.from_scheme_name || l.scheme_name : l.scheme_name;
    out.purchase.push(compact({
      Purchase_Redemption: kind,
      Type_C: product === "mutual_fund" ? picked ?? typeC : undefined,
      Options_C: options,
      Scheme: scheme(fromName, l.notes),
      To_Scheme: transfer && l.from_scheme_name ? scheme(l.scheme_name, null) : undefined,
      Purchase_Amount: !redemption && !options ? amt : l.txn_type === "switch" ? amt : undefined,
      Redemption_Amount: redemption && l.txn_type !== "swp" ? amt : undefined,
      STP_SWP_Amoount: l.txn_type === "stp" || l.txn_type === "swp" ? amt : undefined,
      Status_PR: lineStatus(l),
      Remarks: longText([product !== "mutual_fund" ? l.scheme_name : "", l.notes ?? ""].filter(Boolean).join(" · "), 2000),
    }));
  }
  return out;
}

const rowScheme = (r: ZohoRecord) => String(r.Scheme_Name?.id ?? r.Scheme?.id ?? "");
const rowKind = (r: ZohoRecord) => {
  if (r.Type_SIP) return norm(r.Type_SIP);
  const o = norm(r.Options_C);
  return `${norm(r.Purchase_Redemption)}/${/stp/.test(o) ? "stp" : /swp/.test(o) ? "swp" : /switch/.test(o) ? "switch" : ""}`;
};
const AMOUNT_FIELDS = ["STP_SWP_Amoount", "SIP_Stop_Amount", "SIP_Amount_C", "Redemption_Amount", "Purchase_Amount"] as const;
const rowAmount = (r: ZohoRecord) => Number(AMOUNT_FIELDS.map((f) => r[f]).find((v) => Number(v) > 0)) || 0;

/**
 * What to send so a Zoho subform says what Aina's lines say; undefined when it
 * already does. Rows are paired (same scheme, kind and amount → left alone; same
 * scheme and kind → the amount changes; same kind and amount → the scheme
 * changes), a new line is added, and a row Aina no longer has is removed. A Zoho
 * row with no amount is never removed: it is unfinished Zoho data, not a line
 * someone deleted here. Untouched rows go along as {id}, which changes nothing.
 */
export function mergeSubform(theirs: ZohoRecord[], ours: ZohoRecord[]): ZohoRecord[] | undefined {
  const left = [...theirs];
  const out: ZohoRecord[] = [];
  let changed = false;
  const schemeOk = (t: ZohoRecord, o: ZohoRecord) => !rowScheme(o) || rowScheme(t) === rowScheme(o);
  const amtOk = (t: ZohoRecord, o: ZohoRecord) => Math.abs(rowAmount(t) - rowAmount(o)) < 1;
  const kindOk = (t: ZohoRecord, o: ZohoRecord) => rowKind(t) === rowKind(o);
  let pending = [...ours];
  const pass = (test: (t: ZohoRecord, o: ZohoRecord) => boolean, change: (t: ZohoRecord, o: ZohoRecord) => ZohoRecord | null) => {
    pending = pending.filter((o) => {
      const i = left.findIndex((t) => test(t, o));
      if (i < 0) return true;
      const [t] = left.splice(i, 1);
      const diff = change(t, o);
      if (diff) changed = true;
      out.push({ id: String(t.id), ...(diff ?? {}) });
      return false;
    });
  };
  pass((t, o) => schemeOk(t, o) && kindOk(t, o) && amtOk(t, o), () => null);
  pass((t, o) => !!rowScheme(o) && schemeOk(t, o) && kindOk(t, o), (t, o) => {
    // The amount goes where Zoho keeps it on this row, else where ours would.
    const field = AMOUNT_FIELDS.find((f) => Number(t[f]) > 0) ?? AMOUNT_FIELDS.find((f) => Number(o[f]) > 0);
    return field ? { [field]: rowAmount(o) } : null;
  });
  pass((t, o) => kindOk(t, o) && amtOk(t, o) && rowAmount(o) > 0, (_t, o) =>
    compact({ Scheme_Name: o.Scheme_Name, Scheme: o.Scheme, To_Scheme: o.To_Scheme })
  );
  // A scheme Zoho does not list leaves both rows without one: the only row of its kind is the same row.
  const only = (rows: ZohoRecord[], o: ZohoRecord) => rows.filter((x) => kindOk(x, o) && rowAmount(x) > 0).length === 1;
  const unpaired = [...pending];
  pass((t, o) => !rowScheme(o) && !rowScheme(t) && kindOk(t, o) && rowAmount(t) > 0 && only(left, o) && only(unpaired, o), (t, o) => {
    const field = AMOUNT_FIELDS.find((f) => Number(t[f]) > 0)!;
    return { [field]: rowAmount(o) };
  });
  for (const t of left) {
    if (rowAmount(t) > 0) {
      changed = true;
      out.push({ id: String(t.id), _delete: null });
    } else out.push({ id: String(t.id) });
  }
  for (const o of pending) {
    changed = true;
    out.push(o);
  }
  // Never an empty list: Zoho reads [] as "delete every row".
  return changed && out.length ? out : undefined;
}

const PLATFORM_TO_ZOHO: Array<[RegExp, string]> = [
  [/nse|nmf/i, "NSE"],
  [/mfu|mf utility/i, "MFU"],
  [/cams/i, "CAMS"],
  [/kfin|karvy/i, "KARVY"],
  [/amc/i, "AMC"],
];
/** Products We Care keeps in MF Transaction. */
export const MFT_PRODUCTS = ["mutual_fund", "sif", "pms", "aif"];

/** Zoho's Associate_Name picklist, by the name as Aina writes it where the two differ. */
const ASSOCIATE_TO_ZOHO: Record<string, string> = {
  "Dhiraj Patel": "Dhiraj Patel", "Dixita Patel (Bhopalbhai)": "Dixita Patel(Bhopabhai)", "Harikrushna Gadhvi": "Harikrushna Gaghavi",
  "Jinal Mehta": "Jinal Mehta", "Lalit Panwar": "Lalit Panwar", "Manali Patel": "Manali Patel", "Mitali Rana": "Mitali Rana",
  "Pavan Sachdev": "Pavan Sachdev", "Shital Parikh": "Shital Parikh", "Shradhha Patel": "Shradhha", "Siddharth Verma": "Siddharth Verma",
  "Sonal Bharvad": "Sonal Bharvad",
};

/** The part of an MF Transaction an edit in Aina may change on the record itself. */
export const mftHead = (e: Pick<EntryRow, "business_date" | "investor_id" | "rm_id" | "associate_name">, ctx: MapCtx): ZohoRecord =>
  compact({
    Date_MF: zDate(e.business_date), Client_Name_MF: ref(ctx.contact(e.investor_id)), Owner: ref(ctx.user(e.rm_id)),
    // A name added in Aina that Zoho's list does not have stays in Aina.
    Associate_Name: ASSOCIATE_TO_ZOHO[e.associate_name ?? ""],
  });

export function mapMft(entries: EntryRow[], lines: EntryLineRow[], ctx: MapCtx): Mapped {
  const main = entries.find((e) => e.product_type === "mutual_fund") ?? entries[0];
  if (!main) return { skip: "No entry" };
  if (main.investor_id && !ctx.contact(main.investor_id)) return { waitFor: "The client is not in Zoho yet" };
  const own = lines.filter((l) => MFT_PRODUCTS.includes(l.product_type));
  if (!own.length) return { skip: "No mutual fund, SIF, PMS or AIF lines" };
  const sub = mftSubforms(own, ctx, main.business_type);
  const platform = main.platform ?? "";
  const physical = /physical|cheque/i.test(platform) || !!main.cheque_no;
  const through = PLATFORM_TO_ZOHO.find(([re]) => re.test(platform))?.[1];
  const remarks = [
    main.notes && !/^Zoho MFT/i.test(main.notes) ? main.notes : "",
    sub.unresolved.length ? `Schemes not in Zoho's scheme list: ${[...new Set(sub.unresolved)].join("; ")}` : "",
  ].filter(Boolean).join("\n");
  return {
    data: compact({
      ...mftHead(main, ctx),
      // What was picked on the entry; else what the platform and cheque say.
      Transaction_Type: main.transaction_type === "physical" ? "Physical" : main.transaction_type === "online" ? "Online" : physical ? "Physical" : platform ? "Online" : undefined,
      Transact_Through: through,
      Remarks: longText(remarks),
      SIP_and_SIP_Stop_C: sub.sip,
      Purchase_and_Redempti_01: sub.purchase,
    }),
    createOnly: ["Remarks", "Transaction_Type", "Transact_Through"],
    subforms: { SIP_and_SIP_Stop_C: sub.sip, Purchase_and_Redempti_01: sub.purchase },
  };
}

// ── SIP rejections → SIP Reject (+ SIP Rejection Details) ────────────────

export type RejectionRow = {
  id: string;
  investor_id: string;
  client_name: string | null;
  rejection_date: string;
  rejection_amount: string | number;
  rejection_reason: string | null;
  remarks: string | null;
  scheme_name: string | null;
  recovery_status: string;
  assigned_rm_id: string | null;
  dedup_key: string | null;
};

export const purchaseDone = (status: string) => status === "recovered" || status === "reprocessed";

/** One rejected debit → a SIP Rejection Details row. The firm leaves its status blank until the purchase is done. */
export function rejectionDetail(r: RejectionRow, ctx: MapCtx): ZohoRecord {
  return compact({
    Scheme_Name: ref(ctx.scheme([r.scheme_name])),
    Amount: zNum(r.rejection_amount),
    Status: purchaseDone(r.recovery_status) ? "Purchase done" : undefined,
  });
}

/** The SIP Reject record for a client and date (its details are added by the engine). */
export function mapRejectionParent(r: RejectionRow, ctx: MapCtx): Mapped {
  const who = ctx.contact(r.investor_id);
  if (!who) return { waitFor: "The client is not in Zoho yet" };
  const unresolved = r.scheme_name && !ctx.scheme([r.scheme_name]) ? `Scheme: ${r.scheme_name}` : "";
  return {
    data: compact({
      Name: text(r.client_name || "SIP rejection", 120),
      Client_Name: { id: who },
      Date: zDate(r.rejection_date),
      Reason: longText(r.rejection_reason),
      Remarks: text([r.remarks, unresolved].filter(Boolean).join(" · ")),
      Owner: ref(ctx.user(r.assigned_rm_id)),
    }),
  };
}

// ── Risk profiles ────────────────────────────────────────────────────────

export type RiskRow = {
  id: string;
  investor_id: string;
  client_name: string | null;
  final_category: string;
  email: string | null;
  phone: string | null;
  rm_id: string | null;
};

export function mapRisk(r: RiskRow, ctx: MapCtx): Mapped {
  const who = ctx.contact(r.investor_id);
  if (!who) return { waitFor: "The client is not in Zoho yet" };
  return {
    data: compact({
      Name: text(r.client_name || "Risk profile", 120),
      Clients: { id: who },
      Risk_Assignments: RISK_TO_ZOHO[r.final_category],
      Email: text(r.email, 100),
      Mobile: text(r.phone, 30),
      Owner: ref(ctx.user(r.rm_id)),
    }),
    same: { Risk_Assignments: (t) => sameRisk(t, r.final_category) },
  };
}

// ── Equity brokerage days → Equity ───────────────────────────────────────

export type BrokerageDayRow = {
  id: string;
  trade_date: string;
  brokerage: string | number;
  turnover: string | number | null;
  active_clients: number | null;
  created_by: string | null;
};

export function mapBrokerageDay(r: BrokerageDayRow, ctx: MapCtx): Mapped {
  return {
    data: compact({
      // Zoho's Name on this module is the day's number of active clients (the importer reads it so).
      Name: r.active_clients != null ? String(r.active_clients) : zDate(r.trade_date),
      Date: zDate(r.trade_date),
      Brokerge_Amount: zNum(r.brokerage),
      Turn_Over: zNum(r.turnover),
      Owner: ref(ctx.user(r.created_by)),
    }),
  };
}
