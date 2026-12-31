/**
 * Insurance leads (flag "insuranceLeads", migration 0463). A lead that names an
 * insurance product runs its own short path — New · Contacted · Follow Up ·
 * Qualified · Proposal Sent, then straight to a client, or Lost / Junk — and
 * none of the investment journey's documents, KYC and mandate steps.
 *
 * The status is not a column: it reads from the lead's stage, so the board, the
 * dashboards and the imports keep one vocabulary.
 *
 * Plain module, safe in the browser. The writes are in ./service.ts, the
 * follow-up bell in ./scan.ts.
 */

export const INSURANCE_LEADS_FLAG = "insuranceLeads";

const PERSONAL = ["Health", "Super Top Up", "SISO", "Critical Illness", "Life / Term", "ULIP", "Personal Accident", "Travel"] as const;
const COMMERCIAL = [
  "Motor", "Group Health Insurance", "Group Term Life", "Group Personal Accident", "Workmen Compensation", "Fire & Property",
  "Marine Cargo", "Engineering", "Liability", "Householder", "Fixed Deposit", "Other",
] as const;

export type LeadLine = "personal" | "commercial";
export const LEAD_PRODUCT_GROUPS: ReadonlyArray<{ line: LeadLine; label: string; products: readonly string[] }> = [
  { line: "personal", label: "Personal Lines", products: PERSONAL },
  { line: "commercial", label: "Commercial Lines", products: COMMERCIAL },
];
export const LEAD_PRODUCTS: readonly string[] = [...PERSONAL, ...COMMERCIAL];
/** Personal or Commercial Lines — the insurance desk's own split: whatever is not personal is commercial. */
export const lineOfLeadProduct = (product: string | null | undefined): LeadLine | null =>
  !product ? null : (PERSONAL as readonly string[]).includes(product) ? "personal" : "commercial";

export const POLICY_NATURES = ["New", "Renewal", "Rollover", "Endorsement"] as const;

export type LeadStatusKey = "new" | "contacted" | "follow_up" | "qualified" | "proposal_sent" | "converted" | "lost" | "junk";

/** `stage` is what the status writes on the lead; `reads` every stage that shows as it. */
export const LEAD_STATUSES: ReadonlyArray<{ key: LeadStatusKey; label: string; stage: string; reads: readonly string[] }> = [
  { key: "new", label: "New", stage: "new", reads: ["new"] },
  { key: "contacted", label: "Contacted", stage: "call_done", reads: ["call_done", "contacted", "first_call_pending", "call_back_later", "call_not_connected"] },
  { key: "follow_up", label: "Follow Up", stage: "contact_in_future", reads: ["contact_in_future", "follow_up"] },
  { key: "qualified", label: "Qualified", stage: "meeting_scheduled",
    reads: ["meeting_scheduled", "meeting_pending", "appointment_scheduled", "qualified", "meeting_done", "risk_profile_sent", "risk_profiled"] },
  { key: "proposal_sent", label: "Proposal Sent", stage: "proposal_sent", reads: ["proposal_sent", "proposal_drafted", "proposal_shared"] },
  { key: "converted", label: "Converted", stage: "won_lead", reads: ["won_lead", "converted", "post_meeting_qualified"] },
  { key: "lost", label: "Lost", stage: "not_qualified", reads: ["not_qualified", "lost", "not_interested", "cold"] },
  { key: "junk", label: "Junk", stage: "not_qualified", reads: [] },
];
/** The statuses picked on the lead itself; Converted comes from "Convert to client". */
export const PICKABLE_STATUSES = LEAD_STATUSES.filter((s) => s.key !== "converted");
export const OPEN_STATUS_KEYS: readonly LeadStatusKey[] = ["new", "contacted", "follow_up", "qualified", "proposal_sent"];

/** Every stage an insurance lead can sit in; the investment onboarding steps are not among them. */
export const INSURANCE_LEAD_STAGES: readonly string[] = LEAD_STATUSES.flatMap((s) => s.reads);
/** The steps a board, a list or a sheet may put it in: Won only comes with the client, through Convert to client. */
export const MOVABLE_STAGES: readonly string[] = PICKABLE_STATUSES.flatMap((s) => s.reads);
export const CLOSED_STAGES: readonly string[] = LEAD_STATUSES.filter((s) => !OPEN_STATUS_KEYS.includes(s.key)).flatMap((s) => s.reads);

export const JUNK_REASON = "Duplicate or junk";
export const LOST_REASONS = [
  "Premium too high", "Bought elsewhere / another broker", "Not interested now", "Not reachable", "Not eligible / declined",
] as const;

type LeadLike = { insuranceProduct?: string | null; stage?: string | null; lostReason?: string | null };

/** On the insurance path: it names an insurance product. Only a firm with the flag can set one. */
export const isInsuranceLead = (l: LeadLike | null | undefined): boolean => !!l?.insuranceProduct;

export function insuranceLeadStatus(l: LeadLike): { key: LeadStatusKey; label: string } | null {
  const stage = (l.stage ?? "").trim().toLowerCase() || "new";
  const s = LEAD_STATUSES.find((x) => x.reads.includes(stage));
  if (!s) return null;
  return s.key === "lost" && l.lostReason === JUNK_REASON ? { key: "junk", label: "Junk" } : { key: s.key, label: s.label };
}

/** Why this status change cannot be saved, or null. */
export function statusProblem(key: LeadStatusKey, reason: string | null | undefined): string | null {
  if (key === "converted") return "Use Convert to client.";
  return key === "lost" && !(reason ?? "").trim() ? "Choose why the lead was lost." : null;
}

/** "Health · Renewal" */
export const productAndNature = (l: { insuranceProduct?: string | null; policyNature?: string | null }): string | null =>
  l.insuranceProduct ? [l.insuranceProduct, l.policyNature].filter(Boolean).join(" · ") : null;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
/** A spreadsheet's word for a product or a nature, as the CRM spells it. */
export const readProduct = (v: string): string | null => LEAD_PRODUCTS.find((p) => norm(p) === norm(v)) ?? null;
export const readNature = (v: string): string | null => POLICY_NATURES.find((p) => norm(p) === norm(v)) ?? null;

/** Reminders are for a follow-up up to this many days late; older ones are on the list, not news. */
export const BELL_DAYS = 14;
/** The bell starts at 9 in the morning, India time. */
export const BELL_FROM_HOUR = 9;

export type BellLead = { name: string; product: string | null; due: string };
/** What the bell says about a follow-up due on `due` (yyyy-mm-dd), or null when it should not ring. */
export function followUpBell(lead: BellLead, today: string): { title: string; body: string; severity: "info" | "warning" } | null {
  const late = Math.round((Date.parse(today) - Date.parse(lead.due)) / 86_400_000);
  if (!Number.isFinite(late) || late < 0 || late > BELL_DAYS) return null;
  const was = lead.due.split("-").reverse().join("-");
  return {
    title: late ? "Lead follow-up overdue" : "Lead follow-up today",
    body: [lead.name, lead.product, late ? `was due ${was}` : null].filter(Boolean).join(" · "),
    severity: late ? "warning" : "info",
  };
}
