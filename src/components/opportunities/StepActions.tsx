"use client";

/**
 * The current step's actions on an opportunity card — what each step asks
 * for, as the lead journey does (lib/opportunities/steps.ts has the rules).
 * Each button opens a short pop-up with only what that step needs and the
 * next follow-up date; no notes box (the firm's rule for journey pop-ups).
 *
 * "Schedule meeting" creates the meeting through the Meetings API — the same
 * double-booking check, reminder and attendees as a meeting made there — and
 * then links it to the opportunity.
 *
 * The insurance journeys (flag "insuranceJourneys") add their own steps:
 * the document link is minted and sent from here through the existing
 * client-forms pipeline, and the policy PDF is uploaded to the client's
 * documents before "Policy sent to client" is recorded.
 */

import { FileDrop } from "@/components/ui/FileDrop";
import { useState } from "react";
import {
  CalendarClock, CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Phone, Send, Sparkles, UserCog, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { SelectField } from "@/components/ui/SelectField";
import { DateField } from "@/components/ui/DateField";
import { DateTimeField } from "@/components/ui/DateTimeField";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { notify } from "@/components/ui/Toast";
import { confirmDialog } from "@/components/ui/ConfirmProvider";
import { formatDate, formatMoney } from "@/lib/format";
import type { OpportunityView } from "@/lib/opportunities/journey";
import {
  GENERAL_POLICY_TYPES, INSURANCE_DOCS, LIFE_POLICY_TYPES, MEDICAL_TESTS, POST_ISSUE_CHECKS, VERIFY_CHECKS,
} from "@/lib/opportunities/insurance-journey-data";
import type { Staff } from "./OpportunitiesPanel";

type Action =
  | "log_call" | "schedule_meeting" | "reschedule_meeting" | "meeting_done" | "quote_shared" | "record_acceptance"
  | "assign_ops" | "order_placed"
  | "form_submitted" | "underwriting_cleared" | "policy_issued" | "executed" | "move"
  | "docs_requested" | "docs_received" | "quotes_ready" | "quote_chosen" | "proposal_ready" | "payment_collected"
  | "policy_verified" | "policy_sent" | "quote_eligibility" | "proposal_submitted" | "medicals_done"
  | "declined" | "withdrawn" | "postponed" | "post_issue_done" | "move_back";

type FieldKey =
  | "on" | "outcome" | "meeting" | "assignee" | "amount" | "orderNo" | "formNo" | "policyNo"
  | "docsLink" | "quotes" | "quoteChoice" | "policy" | "payment" | "route" | "tests" | "verify" | "postIssue"
  | "refund" | "reason" | "revisit" | "policyFile" | "lifeQuote";

type Spec = {
  action: Action;
  label: string;
  title: string;
  icon?: React.ReactNode;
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

const MODES: Array<[string, string]> = [["office", "At the office"], ["client_place", "At the client's place"], ["online", "Video call"], ["phone", "Phone call"]];
const OPS_TITLE: Record<string, string> = {
  mf_transaction: "Place the order",
  ins_proposal_form: "Submit the proposal form", ins_underwriting: "Track underwriting", gen_executed: "Execute the investment",
  gi_quotation: "Prepare the quotation", gi_boe: "Fill the proposal", gi_insurer: "Follow the insurer", gi_verify: "Verify the policy",
  li_submitted: "Submit the proposal", li_medicals: "Arrange the medicals", li_decision: "Follow the insurer",
  li_post_issue: "Data entry & app registration",
};
const PAY_MODES: Array<[string, string]> = [["online", "Online"], ["cheque", "Cheque"], ["cash", "Cash"], ["ecs", "ECS / auto-debit"]];
const ROUTES: Array<[string, string]> = [["lic_online", "LIC — online"], ["lic_offline", "LIC — offline"], ["private", "Private insurer's software"]];
const FREQUENCIES: Array<[string, string]> = [["annual", "Yearly"], ["semi_annual", "Half-yearly"], ["quarterly", "Quarterly"], ["monthly", "Monthly"], ["single", "Single"]];
const CHANNELS: Array<[string, string]> = [["both", "WhatsApp and email"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["self", "I will share the link myself"]];

const istDay = (n = 0) => new Date(Date.now() + 5.5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const dayOf = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 36e5).toISOString().slice(0, 10);
/** A day a year on, less one — a general policy's renewal date. */
const yearOn = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

type Quote = { insurer: string; plan: string; premium: string; sumAssured: string };
const quoteOf = (q: unknown): Quote => {
  const r = (q ?? {}) as Record<string, unknown>;
  return { insurer: String(r.insurer ?? ""), plan: String(r.plan ?? ""), premium: r.premium != null ? String(r.premium) : "", sumAssured: r.sumAssured != null ? String(r.sumAssured) : "" };
};
const recorded = (o: OpportunityView, stage: string) => (o.stepDetails?.[stage] ?? {}) as Record<string, unknown>;
const chosenOf = (o: OpportunityView) => (recorded(o, "gi_review").chosen ?? recorded(o, "li_quotation").chosen) as Record<string, unknown> | undefined;

/** The actions the opportunity's current step offers. */
function specsFor(o: OpportunityView): Spec[] {
  const own = stepSpecs(o);
  // Insurance journeys: one step back from any step (replaces Zoho's "Back to …").
  return o.previous
    ? [...own, { action: "move_back", label: "Move back", title: `Move back to "${o.previous.name}"`, icon: <ChevronLeft className="size-4" />, moves: false, fields: [], followUp: false }]
    : own;
}

function stepSpecs(o: OpportunityView): Spec[] {
  const nextName = o.next?.name ?? "";
  const ends = o.next?.key === "won";
  const assign: Spec = {
    action: "assign_ops", label: "Assign to operations", title: OPS_TITLE[o.current.key] ?? "Assign to operations",
    icon: <UserCog className="size-4" />, moves: false, fields: ["assignee"], followUp: false,
  };
  const ok = <CheckCircle2 className="size-4" />;
  const meetingOn = !!o.meeting && ["scheduled", "confirmed", "rescheduled", "in_progress"].includes(o.meeting.status);
  switch (o.current.key) {
    case "identified":
      return [
        { action: "schedule_meeting", label: "Schedule meeting", title: "Schedule a meeting", icon: <CalendarPlus className="size-4" />, primary: true, moves: true, fields: ["meeting"], followUp: true },
        { action: "log_call", label: "Log call", title: "Log a call", icon: <Phone className="size-4" />, moves: true, fields: ["on", "outcome"], onLabel: "Called on", followUp: true },
      ];
    case "discussion":
      return meetingOn
        ? [
            { action: "meeting_done", label: "Meeting done", title: "Meeting done", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Held on", followUp: true },
            { action: "reschedule_meeting", label: "Reschedule", title: "Reschedule the meeting", icon: <CalendarClock className="size-4" />, moves: false, fields: ["meeting"], followUp: true },
          ]
        : [
            { action: "meeting_done", label: "Meeting done", title: "Meeting done", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Held on", followUp: true },
            { action: "schedule_meeting", label: "Schedule meeting", title: "Schedule a meeting", icon: <CalendarPlus className="size-4" />, moves: false, fields: ["meeting"], followUp: true },
            { action: "log_call", label: "Log call", title: "Log a call", icon: <Phone className="size-4" />, moves: false, fields: ["on", "outcome"], onLabel: "Called on", followUp: true },
          ];
    case "proposal":
      return [{ action: "quote_shared", label: "Quote shared outside the CRM", title: "Quote shared", moves: true, fields: ["on"], onLabel: "Shared on", followUp: true }];
    case "accepted":
      return [{ action: "record_acceptance", label: "Client accepted", title: "Client accepted", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Accepted on", followUp: true }];
    case "mf_transaction":
      return [{ action: "order_placed", label: "Order placed", title: "Order placed", icon: ok, primary: true, moves: true, fields: ["amount", "on", "orderNo"], onLabel: "Placed on", followUp: true }, assign];
    case "ins_proposal_form":
      return [{ action: "form_submitted", label: "Proposal form submitted", title: "Proposal form submitted", icon: ok, primary: true, moves: true, fields: ["formNo", "on"], onLabel: "Submitted on", followUp: true }, assign];
    case "ins_underwriting":
      return [{ action: "underwriting_cleared", label: "Underwriting cleared", title: "Underwriting cleared", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Cleared on", followUp: true }, assign];
    case "ins_issued":
      return [{ action: "policy_issued", label: "Policy issued", title: "Policy issued", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["policyNo", "on"], onLabel: "Issued on", followUp: false }];
    case "gen_executed":
      return [{ action: "executed", label: "Executed", title: "Executed", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["on"], onLabel: "Executed on", followUp: false }, assign];
    case "txn_review":
      return [];
    case "rta_check":
      // The RTA data check task is completed from the card first; then this wins it.
      return [{ action: "move", label: "Mark won", title: "Mark won", icon: <Sparkles className="size-4" />,
        primary: !o.gate.some((g) => g.completeTaskId), moves: true, fields: ["on"], onLabel: "Done on", followUp: false }];

    // ── Insurance journeys ──
    case "gi_documents":
    case "li_documents":
      return [
        { action: "docs_received", label: "Documents received", title: "Documents received", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Received on", followUp: true },
        { action: "docs_requested", label: "Send upload link", title: o.current.key === "li_documents" ? "Send the info mail and upload link" : "Send the upload link",
          icon: <Send className="size-4" />, moves: false, fields: ["docsLink"], followUp: true },
      ];
    case "gi_quotation":
      return [{ action: "quotes_ready", label: "Quotes ready", title: "Quotation prepared", icon: ok, primary: true, moves: true, fields: ["quotes", "on"], onLabel: "Prepared on", followUp: true }, assign];
    case "gi_review":
      return [{ action: "quote_chosen", label: "Client chose a quote", title: "Quotation reviewed with the client", icon: ok, primary: true, moves: true, fields: ["quoteChoice", "on"], onLabel: "Reviewed on", followUp: true }];
    case "gi_boe":
      return [{ action: "proposal_ready", label: "Proposal filled", title: "Proposal filled by the back office", icon: ok, primary: true, moves: true, fields: ["on"], onLabel: "Filled on", followUp: true }, assign];
    case "gi_payment":
      return [{ action: "payment_collected", label: "Payment collected", title: "Payment collected", icon: ok, primary: true, moves: true, fields: ["payment", "on"], onLabel: "Collected on", followUp: true }];
    case "gi_insurer":
      return [
        { action: "policy_issued", label: "Policy issued", title: "Policy issued", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["policy", "on"], onLabel: "Issued on", followUp: true },
        { action: "declined", label: "Not issued", title: "Not issued — close it", icon: <XCircle className="size-4" />, moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Not qualified", "Insurer refused", "Client changed mind", "Other"] },
        assign,
      ];
    case "gi_verify":
      return [{ action: "policy_verified", label: "Policy verified", title: "Policy verified", icon: ok, primary: true, moves: true, fields: ["verify", "refund", "on"], onLabel: "Verified on", followUp: true }, assign];
    case "gi_sent":
      return [{ action: "policy_sent", label: "Policy sent to client", title: "Policy sent to the client", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["policyFile", "on"], onLabel: "Sent on", followUp: false }];
    case "li_quotation":
      return [{ action: "quote_eligibility", label: "Quotation ready & eligible", title: "Quotation & eligibility", icon: ok, primary: true, moves: true, fields: ["lifeQuote", "on"], onLabel: "Checked on", followUp: true }];
    case "li_submitted":
      return [{ action: "proposal_submitted", label: "Proposal submitted", title: "Proposal submitted", icon: ok, primary: true, moves: true, fields: ["route", "formNo", "on"], onLabel: "Submitted on", followUp: true }, assign];
    case "li_medicals":
      return [{ action: "medicals_done", label: "Medicals done", title: "Medical reports", icon: ok, primary: true, moves: true, fields: ["tests", "on"], onLabel: "Done on", followUp: true }, assign];
    case "li_decision":
      return [
        { action: "policy_issued", label: "Policy issued", title: "Policy issued", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["policy", "on"], onLabel: "Issued on", followUp: true },
        { action: "postponed", label: "Postponed", title: "Proposal postponed", icon: <CalendarClock className="size-4" />, moves: false, fields: ["reason", "revisit"], followUp: false,
          reasons: ["Insurer postponed (medical)", "Client asked to wait", "Other"] },
        { action: "declined", label: "Declined", title: "Declined by the insurer", icon: <XCircle className="size-4" />, moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Medical grounds", "Not eligible (income / age)", "Underwriting refused", "Other"] },
        { action: "withdrawn", label: "Withdrawn", title: "Proposal withdrawn", icon: <XCircle className="size-4" />, moves: false, fields: ["reason", "refund"], followUp: false,
          reasons: ["Client changed mind", "Premium too high", "Bought elsewhere", "Other"] },
        assign,
      ];
    case "li_post_issue":
      return [{ action: "post_issue_done", label: "Post-issue done", title: "Post-issue", icon: <Sparkles className="size-4" />, primary: true, moves: true, fields: ["postIssue", "on"], onLabel: "Done on", followUp: false }, assign];

    default:
      return o.next
        ? [{ action: "move", label: ends ? "Mark won" : `Move to: ${nextName}`, title: ends ? "Mark won" : `Move to: ${nextName}`,
             icon: ends ? <Sparkles className="size-4" /> : <ChevronRight className="size-4" />, primary: true, moves: true,
             fields: ["on"], onLabel: "Done on", followUp: !ends }]
        : [];
  }
}

export function StepActions({ o, staff, gateOpen, onChange }: {
  o: OpportunityView; staff: Staff[]; gateOpen: boolean; onChange: (v: OpportunityView | undefined) => void;
}) {
  const [open, setOpen] = useState<Spec | null>(null);
  const [busy, setBusy] = useState(false);
  const specs = specsFor(o);
  if (!specs.length) return null;

  async function moveBack(spec: Spec) {
    if (!(await confirmDialog({ title: spec.title, message: "The journey returns to that step. This is logged in the history.", confirmLabel: "Move back" }))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/opportunities/${o.id}/step`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "move_back" }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) notify.error(j.error ?? "Could not move back");
      else notify.success(`Back to "${o.previous?.name ?? "the previous step"}"`);
      if (j.opportunity) onChange(j.opportunity);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {specs.map((s) => (
        <Button key={s.action} size="sm" variant={s.primary ? "primary" : "secondary"} icon={s.icon}
          loading={s.action === "move_back" && busy}
          disabled={s.moves && gateOpen} onClick={() => (s.action === "move_back" ? moveBack(s) : setOpen(s))}>
          {s.label}
        </Button>
      ))}
      {open && <StepDialog o={o} spec={open} staff={staff} onClose={() => setOpen(null)}
        onDone={(v) => { setOpen(null); onChange(v); }} />}
    </>
  );
}

function StepDialog({ o, spec, staff, onClose, onDone }: {
  o: OpportunityView; spec: Spec; staff: Staff[]; onClose: () => void; onDone: (v: OpportunityView) => void;
}) {
  const today = istDay();
  const has = (k: FieldKey) => spec.fields.includes(k);
  const life = o.journey === "ins_life";
  const chosen = chosenOf(o);
  const defaultFollowUp = o.followUpAt && dayOf(o.followUpAt) > today ? dayOf(o.followUpAt) : istDay(2);
  const [on, setOn] = useState(today);
  const [outcome, setOutcome] = useState<"spoke" | "no_answer">("spoke");
  const [meetingAt, setMeetingAt] = useState(() => {
    const base = o.meeting ? new Date(o.meeting.at) : new Date(Date.now() + 864e5);
    if (!o.meeting) base.setHours(11, 0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
  });
  const [mode, setMode] = useState(o.meeting?.mode ?? "office");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueOn, setDueOn] = useState(istDay(2));
  const [amount, setAmount] = useState(() => {
    if (has("payment") && chosen?.premium != null) return String(chosen.premium);
    return o.expectedValue ? String(o.expectedValue) : "";
  });
  const [orderNo, setOrderNo] = useState("");
  const [formNo, setFormNo] = useState("");
  const [policyNo, setPolicyNo] = useState("");
  // A meeting's day is the follow-up unless another is picked (steps.ts).
  const [followUpOn, setFollowUpOn] = useState(has("meeting") ? "" : defaultFollowUp);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // ── insurance journeys ──
  const [channel, setChannel] = useState("both");
  const [quotes, setQuotes] = useState<Quote[]>(() => {
    const had = recorded(o, "gi_quotation").quotes;
    return Array.isArray(had) && had.length ? had.map(quoteOf) : [quoteOf({})];
  });
  const [quoteIndex, setQuoteIndex] = useState<string>("");
  const [lifeQuote, setLifeQuote] = useState<Quote>(() => quoteOf(recorded(o, "li_quotation").chosen));
  const [insurer, setInsurer] = useState(String(chosen?.insurer ?? ""));
  const [plan, setPlan] = useState(String(chosen?.plan ?? ""));
  const [policyType, setPolicyType] = useState("");
  const [premium, setPremium] = useState(chosen?.premium != null ? String(chosen.premium) : "");
  const [sumAssured, setSumAssured] = useState(chosen?.sumAssured != null ? String(chosen.sumAssured) : "");
  const [frequency, setFrequency] = useState("annual");
  const [renewalOn, setRenewalOn] = useState("");
  const [maturityOn, setMaturityOn] = useState("");
  const [termYears, setTermYears] = useState("");
  const [payTermYears, setPayTermYears] = useState("");
  const [payMode, setPayMode] = useState("");
  const [reference, setReference] = useState("");
  const [route, setRoute] = useState("");
  const [tests, setTests] = useState<string[]>([]);
  const [checks, setChecks] = useState<string[]>([]);
  const [refund, setRefund] = useState("");
  const [reason, setReason] = useState(spec.reasons?.[0] ?? "");
  const [revisitOn, setRevisitOn] = useState(istDay(30));
  const [file, setFile] = useState<File | null>(null);
  const noAnswer = has("outcome") && outcome === "no_answer";
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const toggle = (list: string[], set: (v: string[]) => void, k: string) => set(list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);

  async function step(extra: Record<string, unknown>) {
    const res = await fetch(`/api/opportunities/${o.id}/step`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: spec.action, followUpOn: spec.followUp && followUpOn ? followUpOn : null, ...extra }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error(j.error ?? "Could not save");
      if (j.opportunity) onDone(j.opportunity);
      return;
    }
    notify.success(j.stage === "lost" ? "Closed as lost"
      : j.moved
        ? (j.stage === "won" ? "Marked won" : j.skipped?.length ? `Moved on — ${j.skipped.length} step${j.skipped.length === 1 ? "" : "s"} already on file` : "Moved on")
        : "Saved");
    onDone(j.opportunity);
  }

  /** Mint the document link and send it (or hand it to the RM); the step then records how it went out. */
  async function sendDocsLink(): Promise<boolean> {
    const docs = INSURANCE_DOCS[o.journey ?? "ins_general"];
    const r = await fetch("/api/share-tokens", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "document_collection", subjectType: "investor", subjectId: o.investorId, expiresInDays: 7,
        payload: { requiredDocs: docs, clientType: "individual" },
      }),
    });
    const t = await r.json().catch(() => ({}));
    if (!r.ok || !t.url) { notify.error(t.error ?? "Could not create the link"); return false; }
    if (channel === "self") {
      await navigator.clipboard.writeText(t.url).catch(() => {});
      notify.success("Link copied — share it with the client");
      return true;
    }
    const s = await fetch("/api/client-forms/send", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ subjectType: "investor", subjectId: o.investorId, kind: "document_collection", channel, url: t.url }),
    });
    const sj = await s.json().catch(() => ({}));
    if (!s.ok || sj.ok === false) { notify.error(sj.error ?? sj.summary ?? "Could not send the link"); return false; }
    return true;
  }

  /** Upload the policy PDF to the client's documents; returns its id. */
  async function uploadPolicy(): Promise<string | null> {
    if (!file) { notify.error("Choose the policy PDF."); return null; }
    if (file.size > 15 * 1024 * 1024) { notify.error("The file is over 15 MB."); return null; }
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "general");
    fd.append("docType", "insurance_policy");
    const up = await fetch("/api/compliance/upload", { method: "POST", body: fd }).then((r) => r.json()).catch(() => ({}));
    if (!up?.key) { notify.error(up?.error ?? "Could not upload"); return null; }
    const reg = await fetch(`/api/investors/${o.investorId}/documents`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: file.name, storageKey: up.key, mimeType: up.contentType ?? file.type, sizeBytes: up.sizeBytes ?? file.size, category: "other", tags: ["insurance_policy"] }),
    });
    const j = await reg.json().catch(() => ({}));
    if (!reg.ok || !j.id) { notify.error(j.error ?? "Could not save the document"); return null; }
    return j.id as string;
  }

  async function save(force = false) {
    if (noAnswer && !followUpOn) return notify.error("Pick when to try again.");
    if (has("assignee") && !assigneeId) return notify.error("Pick who does it.");
    if (has("amount") && !(Number(amount) > 0)) return notify.error("Enter the amount.");
    if (has("policyNo") && !policyNo.trim()) return notify.error("Enter the policy number.");
    if (has("policy")) {
      if (!policyNo.trim()) return notify.error("Enter the policy number.");
      if (!insurer.trim()) return notify.error("Enter the insurer.");
      if (!policyType) return notify.error("Pick the policy type.");
    }
    if (has("payment") && (!(Number(amount) > 0) || !payMode)) return notify.error("Enter the amount and how the client paid.");
    if (has("quoteChoice") && quoteIndex === "") return notify.error("Pick the quote the client chose.");
    setBusy(true);
    try {
      if (has("meeting")) {
        const when = new Date(meetingAt);
        if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() - 5 * 6e4) return notify.error("Pick a date and time from now on.");
        let meetingId = o.meeting?.id ?? null;
        if (spec.action === "reschedule_meeting" && meetingId) {
          const r = await fetch(`/api/review-meetings/${meetingId}`, {
            method: "PATCH", headers: { "content-type": "application/json" },
            body: JSON.stringify({ meetingDate: when.toISOString(), meetingMode: mode }),
          });
          if (!r.ok) return notify.error((await r.json().catch(() => ({}))).error ?? "Could not move the meeting");
        } else {
          const r = await fetch(`/api/review-meetings`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({
              investorId: o.investorId, category: "new", meetingType: "new_investment_discussion",
              subject: `${o.productLabel} — discussion`, meetingDate: when.toISOString(), durationMinutes: 30,
              meetingMode: mode, force,
            }),
          });
          const j = await r.json().catch(() => ({}));
          if (r.status === 409 && j.error === "rm_conflict") { setConflict(true); return; }
          if (!r.ok) return notify.error(j.error ?? "Could not schedule the meeting");
          meetingId = j.id;
        }
        await step({ meetingId });
        return;
      }
      if (has("docsLink") && !(await sendDocsLink())) return;
      let documentId: string | null = null;
      if (has("policyFile")) {
        documentId = await uploadPolicy();
        if (!documentId) return;
      }
      await step({
        on: has("on") ? on : null,
        outcome: has("outcome") ? outcome : null,
        assigneeId: has("assignee") ? assigneeId : null,
        dueOn: has("assignee") ? dueOn : null,
        amount: has("amount") || has("payment") ? Number(amount) : null,
        orderNo: has("orderNo") ? orderNo.trim() : null,
        formNo: has("formNo") ? formNo.trim() : null,
        policyNo: has("policyNo") || has("policy") ? policyNo.trim() : null,
        channel: has("docsLink") ? channel : null,
        quotes: has("quotes")
          ? quotes.filter((q) => q.insurer.trim()).map((q) => ({ insurer: q.insurer.trim(), plan: q.plan.trim() || null, premium: num(q.premium), sumAssured: num(q.sumAssured) }))
          : null,
        quoteIndex: has("quoteChoice") ? Number(quoteIndex) : null,
        ...(has("lifeQuote")
          ? { insurer: lifeQuote.insurer.trim(), plan: lifeQuote.plan.trim() || null, premium: num(lifeQuote.premium), sumAssured: num(lifeQuote.sumAssured) }
          : {}),
        ...(has("policy")
          ? {
              insurer: insurer.trim(), plan: plan.trim() || null, policyType, premium: num(premium), sumAssured: num(sumAssured),
              frequency: life ? frequency : "annual", startOn: on,
              renewalOn: renewalOn || (life ? null : yearOn(on)),
              maturityOn: life ? maturityOn || null : null,
              termYears: life ? num(termYears) : null, payTermYears: life ? num(payTermYears) : null,
            }
          : {}),
        payMode: has("payment") ? payMode : null,
        reference: has("payment") ? reference.trim() || null : null,
        route: has("route") ? route || null : null,
        tests: has("tests") ? tests : null,
        checks: has("verify") || has("postIssue") ? checks : null,
        refundAmount: has("refund") ? num(refund) : null,
        reason: has("reason") ? reason : null,
        revisitOn: has("revisit") ? revisitOn : null,
        documentId,
      });
    } finally {
      setBusy(false);
    }
  }

  const text = (label: string, value: string, set: (v: string) => void, opts: { required?: boolean; numeric?: boolean; mono?: boolean } = {}) => (
    <Field label={label} required={opts.required} optional={!opts.required}>
      {(id, d) => (
        <input id={id} aria-describedby={d} value={value} inputMode={opts.numeric ? "decimal" : undefined}
          onChange={(e) => set(opts.numeric ? e.target.value.replace(/[^0-9.]/g, "") : e.target.value)}
          className={`input-base w-full${opts.mono ? " font-mono uppercase" : ""}`} />
      )}
    </Field>
  );
  const select = (label: string, value: string, set: (v: string) => void, options: Array<[string, string]>, required = true) => (
    <Field label={label} required={required} optional={!required}>
      {(id, d) => (
        <SelectField id={id} aria-describedby={d} value={value} onChange={(e) => set(e.target.value)} className="w-full">
          <option value="">Select…</option>
          {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </SelectField>
      )}
    </Field>
  );
  const ticks = (label: string, options: Array<[string, string]>, list: string[], set: (v: string[]) => void) => (
    <fieldset>
      <legend className="mb-1.5 text-xs font-medium">{label}</legend>
      <div className="space-y-1.5">
        {options.map(([k, l]) => (
          <label key={k} className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={list.includes(k)} onChange={() => toggle(list, set, k)} />
            {l}
          </label>
        ))}
      </div>
    </fieldset>
  );
  const quoteRow = (q: Quote, set: (q: Quote) => void, i?: number) => (
    <div className="grid grid-cols-2 gap-2">
      {text(i != null ? `Insurer ${i + 1}` : "Insurer", q.insurer, (v) => set({ ...q, insurer: v }), { required: i == null || i === 0 })}
      {text("Plan", q.plan, (v) => set({ ...q, plan: v }))}
      {text("Premium (₹)", q.premium, (v) => set({ ...q, premium: v }), { required: i == null || q.insurer.trim() !== "", numeric: true })}
      {text(life ? "Sum assured (₹)" : "Sum insured (₹)", q.sumAssured, (v) => set({ ...q, sumAssured: v }), { numeric: true })}
    </div>
  );
  const recordedQuotes = (Array.isArray(recorded(o, "gi_quotation").quotes) ? recorded(o, "gi_quotation").quotes as unknown[] : []).map(quoteOf);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className={has("quotes") || has("policy") ? "max-w-lg" : "max-w-md"}>
        <DialogHeader>
          <DialogTitle>{spec.title} — {o.productLabel}</DialogTitle>
        </DialogHeader>
        <div className="mt-4 space-y-3 overflow-y-auto pr-1" style={{ maxHeight: "70vh" }}>
          {has("meeting") && (<>
            <Field label="Date and time" required>
              {(id) => <DateTimeField id={id} aria-label="Meeting date and time" value={meetingAt} onChange={(e) => { setMeetingAt(e.target.value); setConflict(false); }} min={today} />}
            </Field>
            <Field label="Where" required>
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={mode} onChange={(e) => setMode(e.target.value)} className="w-full">
                  {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </SelectField>
              )}
            </Field>
            {conflict && (
              <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
                The RM already has a meeting at that time. Pick another time, or schedule it anyway.
              </p>
            )}
          </>)}
          {has("outcome") && (
            <Field label="Outcome" required>
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={outcome} onChange={(e) => setOutcome(e.target.value as "spoke" | "no_answer")} className="w-full">
                  <option value="spoke">Spoke to the client</option>
                  <option value="no_answer">No answer</option>
                </SelectField>
              )}
            </Field>
          )}
          {has("assignee") && (<>
            <Field label="Who does it" required>
              {(id, d) => (
                <SelectField id={id} aria-describedby={d} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className="w-full" placeholder="Pick a person" searchable>
                  <option value="">Pick a person</option>
                  {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </SelectField>
              )}
            </Field>
            <Field label="Due on" required>
              {(id, d) => <DateField id={id} aria-describedby={d} value={dueOn} onChange={(e) => setDueOn(e.target.value)} min={today} />}
            </Field>
          </>)}

          {/* ── insurance journeys ── */}
          {has("docsLink") && (<>
            {select("Send it by", channel, setChannel, CHANNELS)}
            <div className="rounded-md bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              The client gets a secure upload link for: {INSURANCE_DOCS[o.journey ?? "ins_general"].map((d) => d.label).join(", ")}.
              The step moves on by itself when they upload.
            </div>
          </>)}
          {has("quotes") && (
            <div className="space-y-3">
              {quotes.map((q, i) => (
                <div key={i} className={i > 0 ? "border-t border-border pt-3" : undefined}>
                  {quoteRow(q, (v) => setQuotes(quotes.map((x, j) => (j === i ? v : x))), i)}
                </div>
              ))}
              {quotes.length < 3 && (
                <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setQuotes([...quotes, quoteOf({})])}>
                  + Another insurer's quote
                </button>
              )}
            </div>
          )}
          {has("quoteChoice") && (recordedQuotes.length
            ? select("The client chose", quoteIndex, setQuoteIndex,
                recordedQuotes.map((q, i) => [String(i), `${q.insurer}${q.plan ? ` — ${q.plan}` : ""}${q.premium ? `, ${formatMoney(Number(q.premium))}` : ""}`]))
            : <p className="text-xs text-muted-foreground">No quotes were recorded — move back to "Quotation prepared" and enter them.</p>)}
          {has("lifeQuote") && quoteRow(lifeQuote, setLifeQuote)}
          {has("payment") && (<>
            {text("Amount collected (₹)", amount, setAmount, { required: true, numeric: true })}
            {select("Paid by", payMode, setPayMode, PAY_MODES)}
            {text("Reference / cheque no.", reference, setReference, { mono: true })}
          </>)}
          {has("policy") && (<>
            {text("Policy number", policyNo, setPolicyNo, { required: true, mono: true })}
            <div className="grid grid-cols-2 gap-2">
              {text("Insurer", insurer, setInsurer, { required: true })}
              {text("Plan", plan, setPlan)}
            </div>
            {select("Policy type", policyType, setPolicyType, life ? LIFE_POLICY_TYPES : GENERAL_POLICY_TYPES)}
            <div className="grid grid-cols-2 gap-2">
              {text("Premium (₹)", premium, setPremium, { numeric: true })}
              {text(life ? "Sum assured (₹)" : "Sum insured (₹)", sumAssured, setSumAssured, { numeric: true })}
            </div>
            {life ? (<>
              {select("Premium paid", frequency, setFrequency, FREQUENCIES)}
              <div className="grid grid-cols-2 gap-2">
                {text("Policy term (years)", termYears, setTermYears, { numeric: true })}
                {text("Premium paying term (years)", payTermYears, setPayTermYears, { numeric: true })}
              </div>
              <Field label="Next premium due" optional>
                {(id, d) => <DateField id={id} aria-describedby={d} value={renewalOn} onChange={(e) => setRenewalOn(e.target.value)} />}
              </Field>
              <Field label="Maturity date" optional>
                {(id, d) => <DateField id={id} aria-describedby={d} value={maturityOn} onChange={(e) => setMaturityOn(e.target.value)} />}
              </Field>
            </>) : (
              <Field label="Renewal date" optional hint={`Default: ${formatDate(yearOn(on))}, a year from the issue date.`}>
                {(id, d) => <DateField id={id} aria-describedby={d} value={renewalOn} onChange={(e) => setRenewalOn(e.target.value)} />}
              </Field>
            )}
            <p className="text-xs text-muted-foreground">The policy is recorded on the client's insurance register.</p>
          </>)}
          {has("route") && select("Submitted through", route, setRoute, ROUTES)}
          {has("formNo") && text(has("route") ? "Proposal / application number" : "Proposal form number", formNo, setFormNo, { mono: true })}
          {has("tests") && ticks("Tests done", MEDICAL_TESTS.map((t) => [t, t]), tests, setTests)}
          {has("verify") && ticks("Checked against the quote and the proposal", VERIFY_CHECKS, checks, setChecks)}
          {has("postIssue") && ticks("Done", POST_ISSUE_CHECKS, checks, setChecks)}
          {has("reason") && spec.reasons && select("Why", reason, setReason, spec.reasons.map((r) => [r, r]))}
          {has("revisit") && (
            <Field label="Take it up again on" required>
              {(id, d) => <DateField id={id} aria-describedby={d} value={revisitOn} onChange={(e) => setRevisitOn(e.target.value)} min={istDay(1)} />}
            </Field>
          )}
          {has("refund") && text(spec.action === "policy_verified" ? "Excess premium to refund (₹)" : "Premium to refund (₹)", refund, setRefund, { numeric: true })}
          {has("policyFile") && (
            <Field label="Policy PDF" required hint="Saved to the client's documents.">
              {(id, d) => (
                <FileDrop label="Drop the policy"><input id={id} aria-describedby={d} type="file" accept="application/pdf,image/*"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-sm" /></FileDrop>
              )}
            </Field>
          )}

          {has("amount") && text("Amount (₹)", amount, setAmount, { required: true, numeric: true })}
          {has("orderNo") && text("Order number", orderNo, setOrderNo, { mono: true })}
          {has("policyNo") && text("Policy number", policyNo, setPolicyNo, { required: true, mono: true })}
          {has("on") && (
            <Field label={spec.onLabel ?? "Date"} required>
              {(id, d) => <DateField id={id} aria-describedby={d} value={on} onChange={(e) => setOn(e.target.value)} max={today} />}
            </Field>
          )}
          {spec.followUp && (
            <Field label={noAnswer ? "Try again on" : "Next follow-up"} required={noAnswer} optional={!noAnswer}
              hint={has("meeting") && !followUpOn ? "The meeting day, unless you pick another." : undefined}>
              {(id, d) => <DateField id={id} aria-describedby={d} value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} min={today} />}
            </Field>
          )}
          {has("amount") && o.expectedValue != null && Number(amount) > 0 && Number(amount) !== o.expectedValue && (
            <p className="text-xs text-muted-foreground">Expected was {formatMoney(o.expectedValue)}.</p>
          )}
          {spec.action === "reschedule_meeting" && o.meeting && (
            <p className="text-xs text-muted-foreground">Now on {formatDate(o.meeting.at, "dateTime")}.</p>
          )}
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          {conflict && <Button loading={busy} onClick={() => save(true)}>Schedule anyway</Button>}
          <Button variant="primary" loading={busy} onClick={() => save(false)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
