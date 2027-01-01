/**
 * We Care's lead journey (flag `wcfwLeadFlow`, the firm's request of
 * 2026-12-16): the Zoho Lead Status flow the team already works by, plus the
 * CRM's own required steps (risk profile and proposal).
 *
 *   New → Call Done (Call Back Later / Call Not Connected) → Meeting Done
 *   → risk profile + proposal sent → Proposal Approved → Documents Pending
 *   → Document Collected → KYC Pending → Video / Physical KYC in Process
 *   (rejected → back to Document Collected, with the reason) → KYC Done
 *   → IIN / CAN Created → Activated → Mandate Created → Activated (rejected →
 *   again) → Ready For Transaction → Transact → Won Lead → convert to client
 *   → Family Mapping → Update Information → Review.
 *
 * Every step up to Won Lead is a LEAD step: the Leads board shows it, and the
 * journey makes the lead a client at Won Lead. "Convert to client" on the lead
 * page does it from any step (the firm's request, 2027-01-01) and goes straight
 * to Family Mapping. The stage keys are the standard SOP
 * keys, so automations, the Zoho write-back and imports keep working; what
 * differs is the firm's stored order and names (migration 0360), the moves
 * added for this flow, the buttons on each step and the board's columns.
 *
 * Plain module — read by the server (engine, auto-advance) and the browser
 * (journey buttons, Leads board).
 */

import { STAGE_ACTIONS, type StageAction } from "@/lib/blueprints/stage-actions";
import type { StageTone } from "@/lib/leads/stages";

export const WCFW_LEAD_FLOW_FLAG = "wcfwLeadFlow";

export type LeadFlow = "standard" | "wcfw";

/** The last lead-phase step in We Care's stored order (Not Qualified, after Won Lead). */
export const WCFW_LEAD_PHASE_LAST_KEY = "not_qualified";

/** Every step of We Care's journey, in order. Lead phase = up to and including Not Qualified. */
export const WCFW_ORDER: readonly string[] = [
  "new", "call_done", "call_back_later", "call_not_connected", "contact_in_future",
  "meeting_scheduled", "meeting_pending", "meeting_done", "proposal_sent",
  "request_documents", "documents_pending", "documents_received",
  "kyc_pending", "online_kyc", "physical_kyc", "kyc_registered", "modify_kyc", "kyc_validated",
  "ucc_create", "ucc_activated", "mandate_create", "mandate_activated", "mandate_reject",
  "make_transaction", "transaction_successful", "transaction_failed",
  "rta_forms_ready", "rta_client_signed", "rta_submitted", "rta_processed", "rta_rejected",
  "won_lead", "not_qualified",
  "family_mapping", "update_information", "add_in_review_sheet",
  "insurance_needs_analysis", "insurance_quote", "insurance_proposal", "insurance_underwriting",
  "insurance_policy_issued", "insurance_lost",
];

const LEAD_PHASE_END = WCFW_ORDER.indexOf(WCFW_LEAD_PHASE_LAST_KEY);

/** Position on We Care's journey; an unknown (firm-added) step sorts last. */
export function wcfwIndex(stageKey: string): number {
  const i = WCFW_ORDER.indexOf(stageKey);
  return i < 0 ? WCFW_ORDER.length : i;
}

/** Lead steps are shown on the lead; the rest on the client it became. */
export function wcfwPhase(stageKey: string): "lead" | "client" {
  const i = WCFW_ORDER.indexOf(stageKey);
  return i >= 0 && i <= LEAD_PHASE_END ? "lead" : "client";
}

/** Forward progress on We Care's journey (a lead at Not Qualified is behind everything). */
export function wcfwIsAhead(currentKey: string, targetKey: string): boolean {
  if (currentKey === "not_qualified") return true;
  return wcfwIndex(targetKey) > wcfwIndex(currentKey);
}

/** The We Care names, as Zoho called them. Stored on the firm's stages by 0360; used where the code labels a stage. */
export const WCFW_STAGE_NAMES: Record<string, string> = {
  new: "New",
  call_done: "Call Done",
  call_back_later: "Call Back Later",
  call_not_connected: "Call Not Connected",
  meeting_done: "Meeting Done",
  proposal_sent: "Proposal Sent",
  request_documents: "Proposal Approved",
  documents_pending: "Documents Pending",
  documents_received: "Document Collected",
  kyc_pending: "KYC Pending",
  online_kyc: "Video KYC in Process",
  physical_kyc: "Physical KYC in Process",
  kyc_registered: "KYC In Process",
  kyc_validated: "KYC Done",
  ucc_create: "IIN / CAN Created",
  ucc_activated: "IIN / CAN Activated",
  mandate_create: "Mandate Created",
  mandate_activated: "Mandate Activated",
  mandate_reject: "Mandate Rejected",
  mandate_rejected: "Mandate Rejected",
  make_transaction: "Ready For Transaction",
  transaction_successful: "Transact",
  transaction_failed: "Transaction Failed",
  won_lead: "Won Lead",
  not_qualified: "Not Qualified",
};

/** The Leads board for We Care: one column per part of the Zoho flow. */
export type WcfwColumn = { key: string; label: string; tone: StageTone; members: readonly string[] };

export const WCFW_PIPELINE: readonly WcfwColumn[] = [
  { key: "new", label: "New", tone: "blue", members: ["new"] },
  { key: "call_done", label: "Call Done", tone: "cyan",
    members: ["call_done", "call_back_later", "call_not_connected", "contact_in_future", "contacted", "first_call_pending", "follow_up"] },
  { key: "meeting_scheduled", label: "Meeting Scheduled", tone: "amber",
    members: ["meeting_scheduled", "meeting_pending", "appointment_scheduled", "qualified"] },
  { key: "meeting_done", label: "Meeting Done", tone: "indigo", members: ["meeting_done", "risk_profile_sent", "risk_profiled"] },
  { key: "proposal_sent", label: "Proposal Sent", tone: "purple", members: ["proposal_sent", "proposal_drafted", "proposal_shared"] },
  { key: "documents_pending", label: "Documents", tone: "teal",
    members: ["request_documents", "documents_pending", "documents_received", "docs_requested", "docs_received", "proposal_approved"] },
  { key: "kyc_pending", label: "KYC", tone: "teal",
    members: ["kyc_pending", "online_kyc", "physical_kyc", "kyc_registered", "modify_kyc", "kyc_validated"] },
  { key: "ucc_create", label: "IIN / CAN", tone: "teal", members: ["ucc_create", "ucc_activated"] },
  { key: "mandate_create", label: "Mandate", tone: "teal",
    members: ["mandate_create", "mandate_activated", "mandate_reject", "mandate_rejected"] },
  { key: "make_transaction", label: "Transaction", tone: "teal",
    members: ["make_transaction", "transaction_successful", "transaction_failed",
      "rta_forms_ready", "rta_client_signed", "rta_submitted", "rta_processed", "rta_rejected"] },
  { key: "won_lead", label: "Won Lead", tone: "emerald", members: ["won_lead", "converted", "post_meeting_qualified"] },
  { key: "not_qualified", label: "Not Qualified", tone: "rose", members: ["not_qualified", "lost", "not_interested", "cold"] },
];

export const WCFW_PIPELINE_STAGE_VALUES: readonly string[] = WCFW_PIPELINE.flatMap((c) => c.members);

export function wcfwColumn(stage: string | null | undefined): WcfwColumn | null {
  const s = (stage ?? "").trim().toLowerCase() || "new";
  return WCFW_PIPELINE.find((c) => c.members.includes(s)) ?? null;
}

/** The exact step inside a column, shown on the card ("Video KYC in Process"). */
export function wcfwStageTag(stage: string | null | undefined): string | null {
  const s = (stage ?? "").trim().toLowerCase();
  const col = wcfwColumn(s);
  if (!col || col.members.length === 1 || s === col.key) return null;
  return WCFW_STAGE_NAMES[s] ?? null;
}

/** "KYC · Video KYC in Process" for a list cell. */
export function wcfwStageDisplay(stage: string | null | undefined): string {
  const col = wcfwColumn(stage);
  if (!col) return WCFW_STAGE_NAMES[stage ?? ""] ?? (stage || "—");
  const tag = wcfwStageTag(stage);
  return tag ? `${col.label} · ${tag}` : col.label;
}

/** Moves this flow needs that the standard SOP does not have. The engine allows them for a We Care lead. */
export const WCFW_EXTRA_TRANSITIONS: ReadonlyArray<{ from: string; to: string; name: string }> = [
  { from: "proposal_sent", to: "request_documents", name: "Proposal Approved" },
  { from: "online_kyc", to: "documents_received", name: "Video KYC Rejected" },
  { from: "physical_kyc", to: "documents_received", name: "Physical KYC Rejected" },
  { from: "ucc_activated", to: "make_transaction", name: "Ready For Transaction" },
  { from: "transaction_successful", to: "won_lead", name: "Won Lead" },
  { from: "rta_processed", to: "won_lead", name: "Won Lead" },
  { from: "won_lead", to: "family_mapping", name: "Family Mapping" },
];

/**
 * Where an automatic event takes a We Care lead, when it differs from the
 * standard SOP. A client's approval of the proposal no longer wins the lead —
 * it opens the documents step (insurance still wins: its onboarding runs on
 * the client); conversion, which happens at Won Lead, moves on to Family
 * Mapping. `undefined` = the standard target.
 */
export function wcfwEventTarget(event: string, pipeline: string | null | undefined): string | null | undefined {
  if (event === "proposal.accepted") return pipeline === "insurance" ? "won_lead" : "request_documents";
  if (event === "client.converted") return "family_mapping";
  // A business entry booked / confirmed — a lead has none until it is a client.
  return undefined;
}

const adv = (key: string, label: string, targetStage: string, tone: StageAction["tone"], hint: string, extra: Partial<StageAction> = {}): StageAction => ({
  key, label, tone, targetStage, hint, behaviour: { kind: "advance_only" }, ...extra,
});

/**
 * The buttons on each step of We Care's flow. A step not listed here keeps
 * the standard buttons (STAGE_ACTIONS). `requireReason` asks why before moving.
 */
export const WCFW_STAGE_ACTIONS: Record<string, StageAction[]> = {
  // Meeting Done → the risk profile, then the proposal. Sending a mutual fund
  // proposal already needs the client's confirmed risk profile (proposal send
  // route), so the order is enforced, not only suggested.
  meeting_done: [
    { key: "proposal", label: "Create Proposal", tone: "primary", targetStage: "proposal_sent",
      hint: "Build the proposal. A mutual fund proposal can be sent only after the client has confirmed their risk profile.",
      behaviour: { kind: "proposal", step: "create_or_send" } },
    { key: "risk_profile", label: "Send Risk Profile", tone: "secondary", targetStage: "meeting_done",
      hint: "Send the risk profile questionnaire to the client — needed before a mutual fund proposal.",
      behaviour: { kind: "open_dialog", dialog: "send_risk_profile" } },
    { key: "risk_profile_manual", label: "Fill Risk Profile", tone: "secondary", targetStage: "meeting_done",
      hint: "Fill in the questionnaire with the client now.",
      behaviour: { kind: "open_dialog", dialog: "capture_risk_profile_manually" } },
    adv("not_qualified", "Not Qualified", "not_qualified", "danger", "Close the lead — asks why."),
  ],
  proposal_sent: [
    { key: "approved", label: "Proposal Approved", tone: "success", targetStage: "request_documents",
      hint: "The client approved the proposal. Marks it accepted and sends the document checklist.",
      behaviour: { kind: "proposal", step: "accept" } },
    { key: "open_proposal", label: "View Proposal", tone: "secondary", targetStage: "proposal_sent",
      hint: "Open the proposal the client has — resend it, or revise it.", behaviour: { kind: "proposal", step: "open" } },
    { key: "follow_up_meeting", label: "Schedule Follow-up Meeting", tone: "secondary", targetStage: "meeting_scheduled",
      hint: "Walk the client through the proposal again.", behaviour: { kind: "open_dialog", dialog: "schedule_meeting" } },
    adv("not_qualified", "Proposal Declined", "not_qualified", "danger", "Close the lead — asks why."),
  ],
  request_documents: [
    { key: "send_checklist", label: "Documents Pending — Send Checklist", tone: "primary", targetStage: "documents_pending",
      hint: "Emails and WhatsApps the client a secure upload link.",
      behaviour: { kind: "call_api", endpoint: "/api/leads/{id}/send-doc-checklist", afterStage: "documents_pending" } },
    adv("docs_received", "Document Collected", "documents_received", "secondary", "The documents were given in person."),
  ],
  documents_pending: [
    adv("docs_received", "Document Collected", "documents_received", "primary", "All documents are in."),
    { key: "resend", label: "Resend Link", tone: "secondary", targetStage: "documents_pending",
      hint: "Re-send the upload link.", behaviour: { kind: "call_api", endpoint: "/api/leads/{id}/send-doc-checklist" } },
  ],
  documents_received: [
    adv("kyc_pending", "KYC Pending", "kyc_pending", "primary", "KYC has to be done."),
    adv("kyc_done", "KYC is Done", "kyc_validated", "secondary", "The client's KYC is already in order."),
  ],
  kyc_pending: [
    adv("video_kyc", "Video KYC in Process", "online_kyc", "primary", "KYC by video."),
    adv("physical_kyc", "Physical KYC in Process", "physical_kyc", "secondary", "KYC on paper."),
  ],
  online_kyc: [
    adv("video_done", "Video KYC Done", "kyc_validated", "success", "KYC is done."),
    adv("video_rejected", "Video KYC Rejected", "documents_received", "danger", "Back to Document Collected — asks why.", { requireReason: true }),
  ],
  physical_kyc: [
    adv("physical_done", "Physical KYC Done", "kyc_validated", "success", "KYC is done."),
    adv("physical_rejected", "Physical KYC Rejected", "documents_received", "danger", "Back to Document Collected — asks why.", { requireReason: true }),
  ],
  kyc_validated: [
    adv("ucc_create", "IIN / CAN Created", "ucc_create", "primary", "The IIN (NSE) or CAN (MFU) has been created."),
  ],
  ucc_create: [
    adv("ucc_activated", "IIN / CAN Activated", "ucc_activated", "primary", "Asks for the IIN / CAN number."),
  ],
  ucc_activated: [
    adv("mandate_create", "Mandate Created", "mandate_create", "primary", "Register the SIP mandate."),
    adv("ready_lumpsum", "Ready For Transaction (no mandate)", "make_transaction", "secondary", "Lumpsum only — no mandate needed."),
  ],
  mandate_create: [
    adv("mandate_activated", "Mandate Activated", "mandate_activated", "success", "Asks for the mandate details."),
    adv("mandate_rejected", "Mandate Rejected", "mandate_reject", "danger", "Asks why.", { requireReason: true }),
  ],
  mandate_reject: [
    adv("mandate_again", "Mandate Created Again", "mandate_create", "primary", "Register the mandate again."),
  ],
  mandate_activated: [
    adv("ready", "Ready For Transaction", "make_transaction", "primary", "Everything is in place for the first investment."),
  ],
  make_transaction: [
    adv("transact", "Transact", "transaction_successful", "success", "The first transaction is done."),
    adv("failed", "Transaction Failed", "transaction_failed", "danger", "Asks why.", { requireReason: true }),
  ],
  transaction_failed: [
    adv("retry", "Ready For Transaction Again", "make_transaction", "primary", "Try the transaction again."),
  ],
  transaction_successful: [
    adv("won", "Won Lead", "won_lead", "success", "The lead is won — convert it to a client next."),
  ],
  rta_processed: [
    adv("won", "Won Lead", "won_lead", "success", "The lead is won — convert it to a client next."),
  ],
  // Won Lead: the "Convert to Client" panel on the journey does the rest.
  won_lead: [],
  not_qualified: [
    { key: "call_again", label: "Call Again", tone: "secondary", targetStage: "call_done",
      hint: "Restart the conversation.", behaviour: { kind: "open_dialog", dialog: "log_call" } },
  ],
};

/** The main line of the lead's journey: what "Skip" can jump to (no call-back loops, rejections or paper-form steps). */
export const WCFW_MAIN_LINE: readonly string[] = [
  "new", "call_done", "meeting_scheduled", "meeting_done", "proposal_sent",
  "request_documents", "documents_pending", "documents_received", "kyc_pending", "kyc_validated",
  "ucc_create", "ucc_activated", "mandate_create", "mandate_activated",
  "make_transaction", "transaction_successful", "won_lead",
];

/**
 * The steps "Skip" offers from here (the firm's request, 2027-01-01): every
 * later main step, and which one it starts on — the one AFTER the next step,
 * since the next step is what is being skipped (a lead waiting on a call skips
 * the call). A closed lead is reopened with
 * its own button, and an insurance lead has no such journey.
 */
export function wcfwSkipSteps(current: string, pipeline?: string | null): { steps: string[]; start: string } | null {
  if (pipeline === "insurance" || current === "not_qualified" || wcfwPhase(current) !== "lead") return null;
  const steps = WCFW_MAIN_LINE.filter((k) => wcfwIndex(k) > wcfwIndex(current));
  const waitingOnCall = ["call_back_later", "call_not_connected", "contact_in_future"].includes(current);
  return steps.length ? { steps, start: (waitingOnCall ? undefined : steps[1]) ?? steps[0] } : null;
}

/** Whether `from → to` is one of the moves added for We Care. */
export function wcfwAllowsMove(from: string, to: string): { name: string } | null {
  const t = WCFW_EXTRA_TRANSITIONS.find((x) => x.from === from && x.to === to);
  return t ? { name: t.name } : null;
}

/** The buttons for a step: We Care's where it has its own, else the standard SOP's. */
export function stageActionsFor(flow: LeadFlow | null | undefined, stage: string): StageAction[] {
  if (flow === "wcfw" && Object.prototype.hasOwnProperty.call(WCFW_STAGE_ACTIONS, stage)) return WCFW_STAGE_ACTIONS[stage];
  return STAGE_ACTIONS[stage] ?? [];
}

/**
 * The Clients board for We Care (2026-12-17). Documents, KYC, IIN / CAN,
 * mandate and the first transaction are LEAD steps here, so a client's board
 * holds only what comes after conversion. A client converted before this
 * journey and still parked on one of those steps sits in "Onboarding from
 * before" until someone moves it on — never silently moved.
 */
export const WCFW_FROM_BEFORE = "__from_before";
export const WCFW_CLIENT_BOARD: ReadonlyArray<{ key: string; label: string; tone: string }> = [
  { key: WCFW_FROM_BEFORE, label: "Older onboarding", tone: "amber" },
  { key: "family_mapping", label: "Family Mapping", tone: "cyan" },
  { key: "update_information", label: "Update Information", tone: "cyan" },
  { key: "add_in_review_sheet", label: "Review", tone: "emerald" },
];

/** Which column of We Care's Clients board a client's journey step falls in. */
export function wcfwClientBoardColumn(stageKey: string | null | undefined): string {
  const s = (stageKey ?? "").trim().toLowerCase();
  if (s === "family_mapping" || s === "update_information" || s === "add_in_review_sheet") return s;
  // Won Lead is where conversion leaves the journey: the next step is Family Mapping.
  if (s === "won_lead") return "family_mapping";
  if (s && s !== WCFW_LEAD_PHASE_LAST_KEY && wcfwPhase(s) === "lead") return WCFW_FROM_BEFORE;
  return "add_in_review_sheet";
}
