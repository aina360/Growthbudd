/**
 * What the opportunity's current step offers — the app's copy of the CRM's
 * StepActions specsFor (components/opportunities/StepActions.tsx; the rules
 * are lib/opportunities/steps.ts). Each action opens a pop-up asking only for
 * what that step needs and the next follow-up — no notes box (the firm's rule
 * for journey pop-ups). Pure, so it is tested without a screen.
 *
 * The journey's steps themselves come from the server (GET /api/opportunities/
 * [id] → stages, current, next, previous): the card draws whatever it
 * returns. Only the ACTIONS are listed here, by step key, and a step this
 * build does not know falls back to "Move to: <next>" with a date — so an MF,
 * general, or insurance journey (general & health, life — LIC / private) all
 * work, and a newer server's step still moves.
 */

import type { OpportunityView } from "./api";

export type StepAction =
  | "log_call" | "schedule_meeting" | "reschedule_meeting" | "meeting_done" | "quote_shared" | "record_acceptance"
  | "assign_ops" | "order_placed" | "form_submitted" | "underwriting_cleared" | "policy_issued" | "executed" | "move"
  | "docs_requested" | "docs_received" | "quotes_ready" | "quote_chosen" | "proposal_ready" | "payment_collected"
  | "policy_verified" | "policy_sent" | "quote_eligibility" | "proposal_submitted" | "medicals_done"
  | "declined" | "withdrawn" | "postponed" | "post_issue_done" | "move_back";

export type FieldKey =
  | "on" | "outcome" | "meeting" | "assignee" | "amount" | "orderNo" | "formNo" | "policyNo"
  | "docsLink" | "quotes" | "quoteChoice" | "policy" | "payment" | "route" | "tests" | "verify" | "postIssue"
  | "refund" | "reason" | "revisit" | "policyFile" | "lifeQuote";

export type Spec = {
  action: StepAction;
  /** The button. */
  label: string;
  /** The pop-up's title (defaults to the label). */
  title?: string;
  primary?: boolean;
  /** Moves the journey on — so the next step's gate applies. */
  moves: boolean;
  fields: FieldKey[];
  onLabel?: string;
  /** Ask for the next follow-up (not when the step ends the journey). */
  followUp: boolean;
  /** The reasons a closing / parking action offers. */
  reasons?: string[];
};

/** Back-office steps whose work can be handed to an operations person (server OPS_STEPS). */
export const OPS_TITLE: Record<string, string> = {
  mf_transaction: "Place the order",
  ins_proposal_form: "Submit the proposal form", ins_underwriting: "Track underwriting", gen_executed: "Execute the investment",
  gi_quotation: "Prepare the quotation", gi_boe: "Fill the proposal", gi_insurer: "Follow the insurer", gi_verify: "Verify the policy",
  li_submitted: "Submit the proposal", li_medicals: "Arrange the medicals", li_decision: "Follow the insurer",
  li_post_issue: "Data entry & app registration",
};

type StepView = Pick<OpportunityView, "current" | "next" | "gate" | "meeting"> & Partial<Pick<OpportunityView, "previous">>;

/** The actions the current step offers, then "Move back" on an insurance journey. */
export function specsFor(o: StepView): Spec[] {
  const own = stepSpecs(o);
  return o.previous
    ? [...own, { action: "move_back", label: "Move back", title: `Move back to "${o.previous.name}"`, moves: false, fields: [], followUp: false }]
    : own;
}

function stepSpecs(o: StepView): Spec[] {
  const ends = o.next?.key === "won";
  const assign: Spec = { action: "assign_ops", label: "Assign to operations", title: OPS_TITLE[o.current.key] ?? "Assign to operations", moves: false, fields: ["assignee"], followUp: false };
  const meetingOn = !!o.meeting && ["scheduled", "confirmed", "rescheduled", "in_progress"].includes(o.meeting.status);
  switch (o.current.key) {
    case "identified":
      return [
        { action: "schedule_meeting", label: "Schedule meeting", primary: true, moves: true, fields: ["meeting"], followUp: true },
        { action: "log_call", label: "Log call", moves: true, fields: ["on", "outcome"], onLabel: "Called on", followUp: true },
      ];
    case "discussion":
      return meetingOn
        ? [
            { action: "meeting_done", label: "Meeting done", primary: true, moves: true, fields: ["on"], onLabel: "Held on", followUp: true },
            { action: "reschedule_meeting", label: "Reschedule", title: "Reschedule the meeting", moves: false, fields: ["meeting"], followUp: true },
          ]
        : [
            { action: "meeting_done", label: "Meeting done", primary: true, moves: true, fields: ["on"], onLabel: "Held on", followUp: true },
            { action: "schedule_meeting", label: "Schedule meeting", moves: false, fields: ["meeting"], followUp: true },
            { action: "log_call", label: "Log call", moves: false, fields: ["on", "outcome"], onLabel: "Called on", followUp: true },
          ];
    case "proposal":
      return [{ action: "quote_shared", label: "Quote shared outside the CRM", title: "Quote shared", moves: true, fields: ["on"], onLabel: "Shared on", followUp: true }];
    case "accepted":
      return [{ action: "record_acceptance", label: "Client accepted", primary: true, moves: true, fields: ["on"], onLabel: "Accepted on", followUp: true }];
    case "mf_transaction":
      return [{ action: "order_placed", label: "Order placed", primary: true, moves: true, fields: ["amount", "on", "orderNo"], onLabel: "Placed on", followUp: true }, assign];
    case "ins_proposal_form":
      return [{ action: "form_submitted", label: "Proposal form submitted", primary: true, moves: true, fields: ["formNo", "on"], onLabel: "Submitted on", followUp: true }, assign];
    case "ins_underwriting":
      return [{ action: "underwriting_cleared", label: "Underwriting cleared", primary: true, moves: true, fields: ["on"], onLabel: "Cleared on", followUp: true }, assign];
    case "ins_issued":
      return [{ action: "policy_issued", label: "Policy issued", primary: true, moves: true, fields: ["policyNo", "on"], onLabel: "Issued on", followUp: false }];
    case "gen_executed":
      return [{ action: "executed", label: "Executed", primary: true, moves: true, fields: ["on"], onLabel: "Executed on", followUp: false }, assign];
    case "txn_review":
      return [];
    case "rta_check":
      // The RTA data check task is completed from the card first; then this wins it.
      return [{ action: "move", label: "Mark won", primary: !o.gate.some((g) => g.completeTaskId), moves: true, fields: ["on"], onLabel: "Done on", followUp: false }];

    // ── Insurance journeys (general & health: gi_*; life: li_*) ──
    case "gi_documents":
    case "li_documents":
      return [
        { action: "docs_received", label: "Documents received", primary: true, moves: true, fields: ["on"], onLabel: "Received on", followUp: true },
        { action: "docs_requested", label: "Send upload link", title: o.current.key === "li_documents" ? "Send the info mail and upload link" : "Send the upload link",
          moves: false, fields: ["docsLink"], followUp: true },
      ];
    case "gi_quotation":
      return [{ action: "quotes_ready", label: "Quotes ready", title: "Quotation prepared", primary: true, moves: true, fields: ["quotes", "on"], onLabel: "Prepared on", followUp: true }, assign];
    case "gi_review":
      return [{ action: "quote_chosen", label: "Client chose a quote", title: "Quotation reviewed with the client", primary: true, moves: true, fields: ["quoteChoice", "on"], onLabel: "Reviewed on", followUp: true }];
    case "gi_boe":
      return [{ action: "proposal_ready", label: "Proposal filled", title: "Proposal filled by the back office", primary: true, moves: true, fields: ["on"], onLabel: "Filled on", followUp: true }, assign];
    case "gi_payment":
      return [{ action: "payment_collected", label: "Payment collected", primary: true, moves: true, fields: ["payment", "on"], onLabel: "Collected on", followUp: true }];
    case "gi_insurer":
      return [
        { action: "policy_issued", label: "Policy issued", primary: true, moves: true, fields: ["policy", "on"], onLabel: "Issued on", followUp: true },
        { action: "declined", label: "Not issued", title: "Not issued — close it", moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Not qualified", "Insurer refused", "Client changed mind", "Other"] },
        assign,
      ];
    case "gi_verify":
      return [{ action: "policy_verified", label: "Policy verified", primary: true, moves: true, fields: ["verify", "refund", "on"], onLabel: "Verified on", followUp: true }, assign];
    case "gi_sent":
      return [{ action: "policy_sent", label: "Policy sent to client", title: "Policy sent to the client", primary: true, moves: true, fields: ["policyFile", "on"], onLabel: "Sent on", followUp: false }];
    case "li_quotation":
      return [{ action: "quote_eligibility", label: "Quotation ready & eligible", title: "Quotation & eligibility", primary: true, moves: true, fields: ["lifeQuote", "on"], onLabel: "Checked on", followUp: true }];
    case "li_submitted":
      return [{ action: "proposal_submitted", label: "Proposal submitted", primary: true, moves: true, fields: ["route", "formNo", "on"], onLabel: "Submitted on", followUp: true }, assign];
    case "li_medicals":
      return [{ action: "medicals_done", label: "Medicals done", title: "Medical reports", primary: true, moves: true, fields: ["tests", "on"], onLabel: "Done on", followUp: true }, assign];
    case "li_decision":
      return [
        { action: "policy_issued", label: "Policy issued", primary: true, moves: true, fields: ["policy", "on"], onLabel: "Issued on", followUp: true },
        { action: "postponed", label: "Postponed", title: "Proposal postponed", moves: false, fields: ["reason", "revisit"], followUp: false,
          reasons: ["Insurer postponed (medical)", "Client asked to wait", "Other"] },
        { action: "declined", label: "Declined", title: "Declined by the insurer", moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Medical grounds", "Not eligible (income / age)", "Underwriting refused", "Other"] },
        { action: "withdrawn", label: "Withdrawn", title: "Proposal withdrawn", moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Client changed mind", "Premium too high", "Bought elsewhere", "Other"] },
        assign,
      ];
    case "li_post_issue":
      return [{ action: "post_issue_done", label: "Post-issue done", title: "Post-issue", primary: true, moves: true, fields: ["postIssue", "on"], onLabel: "Done on", followUp: false }, assign];
    default:
      return o.next
        ? [{ action: "move", label: ends ? "Mark won" : `Move to: ${o.next.name}`, primary: true, moves: true, fields: ["on"], onLabel: "Done on", followUp: !ends }]
        : [];
  }
}

// ── What earlier steps recorded (OpportunityView.stepDetails) ──

export type Quote = { insurer: string; plan: string; premium: string; sumAssured: string };

/** A recorded quote as form strings. */
export function quoteOf(q: unknown): Quote {
  const r = (q ?? {}) as Record<string, unknown>;
  return { insurer: String(r.insurer ?? ""), plan: String(r.plan ?? ""), premium: r.premium != null ? String(r.premium) : "", sumAssured: r.sumAssured != null ? String(r.sumAssured) : "" };
}

export const recorded = (o: Pick<OpportunityView, "stepDetails">, stage: string): Record<string, unknown> =>
  ((o.stepDetails ?? {})[stage] ?? {}) as Record<string, unknown>;

/** The quotes "Quotation prepared" recorded. */
export function recordedQuotes(o: Pick<OpportunityView, "stepDetails">): Quote[] {
  const q = recorded(o, "gi_quotation").quotes;
  return Array.isArray(q) ? q.map(quoteOf) : [];
}

/** The quote the client chose (general) or the quotation (life). */
export function chosenQuote(o: Pick<OpportunityView, "stepDetails">): Record<string, unknown> | undefined {
  const c = recorded(o, "gi_review").chosen ?? recorded(o, "li_quotation").chosen;
  return c && typeof c === "object" ? (c as Record<string, unknown>) : undefined;
}

/** "" → null, else the number. */
export const numOrNull = (v: string): number | null => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** The quotes as the server takes them: blank rows dropped, numbers as numbers. */
export function cleanQuotes(quotes: Quote[]): Array<{ insurer: string; plan: string | null; premium: number | null; sumAssured: number | null }> {
  return quotes
    .filter((q) => q.insurer.trim())
    .map((q) => ({ insurer: q.insurer.trim(), plan: q.plan.trim() || null, premium: numOrNull(q.premium), sumAssured: numOrNull(q.sumAssured) }));
}

/** A day a year on, less one — a general policy's default renewal date. */
export function yearOn(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The toast after a step: what happened, in the web's words. */
export function stepToast(r: { moved?: boolean; stage?: string; skipped?: string[] }, action: StepAction): string {
  if (r.stage === "lost") return "Closed as lost";
  if (action === "postponed") return "Parked — you'll be reminded before the date";
  if (!r.moved) return "Saved";
  if (r.stage === "won") return "Marked won";
  const n = r.skipped?.length ?? 0;
  return n ? `Moved on — ${n} step${n === 1 ? "" : "s"} already on file` : "Moved on";
}
