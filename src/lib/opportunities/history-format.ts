/**
 * The opportunity Timeline's wording. Pure: no database, no React
 * (tests/opportunity-history.test.ts). Turns the rows of migration 0312, the
 * journey's stage history and the linked tasks' history into the same lines the
 * task Timeline draws.
 */
import { formatMoney } from "@/lib/format";
import { describeChanges, formatDay, formatDue, formatInstant, type ChangeLine, type RawChange, type TimelineLookups } from "@/lib/tasks/history-format";
import { stageName } from "./stages";

export type OpportunityLookups = {
  /** user id → name */
  users: Map<string, string>;
  /** meeting id → when it is (ISO) */
  meetings: Map<string, string>;
};

const FIELD_ORDER = [
  "status", "parked_at", "revisit_on", "parked_reason", "lost_reason", "expected_value", "investment_mode",
  "owner_id", "co_owner_id", "meeting_id", "needs_analysis", "notes", "step_details",
];

const LABELS: Record<string, string> = {
  status: "Status",
  expected_value: "Expected Value",
  investment_mode: "Investment Mode",
  owner_id: "Owner",
  co_owner_id: "Co-owner",
  notes: "Notes",
  lost_reason: "Lost Reason",
  revisit_on: "Revisit Date",
  parked_reason: "Waiting For",
  meeting_id: "Meeting",
};

const STATUS: Record<string, string> = { open: "Open", won: "Won", lost: "Lost" };
const MODE: Record<string, string> = { sip: "SIP", lumpsum: "Lumpsum" };

const blank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);

const clip = (s: string, max = 240) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
};

const money = (v: unknown): string | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? formatMoney(n) : null;
};

function value(field: string, v: unknown, lookups: OpportunityLookups): string | null {
  if (blank(v)) return null;
  if (field === "status") return STATUS[String(v)] ?? String(v);
  if (field === "investment_mode") return MODE[String(v)] ?? String(v);
  if (field === "expected_value") return money(v) ?? String(v);
  if (field === "owner_id" || field === "co_owner_id") return lookups.users.get(String(v)) ?? "a removed user";
  if (field === "revisit_on") return formatDay(v) ?? String(v);
  if (field === "meeting_id") {
    const at = lookups.meetings.get(String(v));
    return at ? `meeting on ${formatInstant(at)}` : "a meeting that is no longer available";
  }
  return clip(String(v));
}

const NEEDS: Array<[string, string, boolean]> = [
  ["annualIncome", "Annual income", true],
  ["dependants", "Dependants", false],
  ["existingCover", "Existing cover", true],
  ["coverNeeded", "Cover needed", true],
  ["liabilities", "Liabilities", true],
  ["notes", "Notes", false],
];

function needsLines(from: unknown, to: unknown): string[] {
  const a = (from ?? {}) as Record<string, unknown>;
  const b = (to ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  for (const [key, label, isMoney] of NEEDS) {
    const show = (v: unknown) => (blank(v) ? null : isMoney ? money(v) : clip(String(v), 120));
    const x = show(a[key]), y = show(b[key]);
    if (x === y) continue;
    out.push(x == null ? `${label}: ${y}` : y == null ? `${label} cleared (was ${x})` : `${label}: ${x} → ${y}`);
  }
  return out;
}

// ── What a journey step recorded (step_details) ─────────────────────────────

const ACTIONS: Record<string, string> = {
  log_call: "Call logged",
  schedule_meeting: "Meeting scheduled",
  reschedule_meeting: "Meeting rescheduled",
  meeting_done: "Meeting held",
  quote_shared: "Quote shared",
  record_acceptance: "Acceptance recorded",
  assign_ops: "Handed to operations",
  order_placed: "Order placed",
  form_submitted: "Proposal form submitted",
  underwriting_cleared: "Underwriting cleared",
  policy_issued: "Policy issued",
  executed: "Investment executed",
  move: "Step done",
  docs_requested: "Documents requested",
  docs_received: "Documents received",
  quotes_ready: "Quotation prepared",
  quote_chosen: "Quote chosen",
  proposal_ready: "Proposal filled",
  payment_collected: "Payment collected",
  policy_verified: "Policy verified",
  policy_sent: "Policy sent",
  quote_eligibility: "Quotation and eligibility",
  proposal_submitted: "Proposal submitted",
  medicals_done: "Medicals done",
  declined: "Declined by the insurer",
  withdrawn: "Proposal withdrawn",
  postponed: "Proposal postponed",
  post_issue_done: "Post-issue work done",
};

const CHANNEL: Record<string, string> = { whatsapp: "by WhatsApp", email: "by email", both: "by WhatsApp and email", self: "shared by hand" };
const PAY: Record<string, string> = { cash: "cash", online: "online", cheque: "cheque", ecs: "ECS / auto-debit" };
const ROUTE: Record<string, string> = { lic_online: "LIC — online", lic_offline: "LIC — offline", private: "private insurer" };

type Step = Record<string, unknown>;
type Quote = { insurer?: string; premium?: number | null };

const quote = (q: unknown): string | null => {
  const x = q as Quote | null;
  if (!x?.insurer) return null;
  const p = money(x.premium);
  return p ? `${x.insurer} ${p}` : x.insurer;
};

/** The facts of one recorded step. Only the fields its own action captures: the stored object keeps older ones. */
function stepDetail(d: Step): string {
  const action = String(d.action ?? "");
  const parts: Array<string | null | undefined> = [];
  const str = (k: string) => (blank(d[k]) ? null : clip(String(d[k]), 120));
  const day = (k: string) => (blank(d[k]) ? null : formatDay(d[k]));
  const no = (label: string, k: string) => (str(k) ? `${label} ${str(k)}` : null);

  if (action === "log_call") parts.push(d.outcome === "no_answer" ? "no answer" : d.outcome === "spoke" ? "spoke to the client" : null);
  if (action === "schedule_meeting" || action === "reschedule_meeting") parts.push(blank(d.meetingAt) ? null : `for ${formatInstant(d.meetingAt)}`);
  if (action === "order_placed") parts.push(money(d.amount), no("order no.", "orderNo"));
  if (action === "form_submitted") parts.push(no("form no.", "formNo"));
  if (action === "policy_issued") parts.push(no("policy no.", "policyNo"), str("insurer"));
  if (action === "assign_ops") parts.push(str("assigneeName"), day("dueOn") ? `due ${day("dueOn")}` : null);
  if (action === "docs_requested") parts.push(CHANNEL[String(d.channel)] ?? null);
  if (action === "quotes_ready") parts.push(Array.isArray(d.quotes) ? d.quotes.map(quote).filter(Boolean).join(", ") : null);
  if (action === "quote_chosen" || action === "quote_eligibility") parts.push(quote(d.chosen));
  if (action === "payment_collected") parts.push(money(d.amount), PAY[String(d.payMode)] ?? null, no("ref.", "reference"));
  if (action === "policy_verified") parts.push(money(d.refundAmount) ? `refund ${money(d.refundAmount)}` : null);
  if (action === "proposal_submitted") parts.push(ROUTE[String(d.route)] ?? null, no("form no.", "formNo"));
  if (action === "medicals_done") parts.push(Array.isArray(d.tests) ? d.tests.map(String).join(", ") : null);
  if (action === "declined" || action === "withdrawn") parts.push(str("reason"), money(d.refundAmount) ? `refund ${money(d.refundAmount)}` : null);
  if (action === "postponed") parts.push(day("revisitOn") ? `until ${day("revisitOn")}` : null);
  // The date the person said it happened, when they gave one.
  if (day("on")) parts.push(`on ${day("on")}`);
  return parts.filter(Boolean).join(" · ");
}

function stepLines(to: unknown): ChangeLine[] {
  const steps = (to ?? {}) as Record<string, Step | null>;
  const out: ChangeLine[] = [];
  for (const [stage, d] of Object.entries(steps)) {
    if (!d || typeof d !== "object") continue;
    const detail = stepDetail(d);
    out.push({
      field: `step:${stage}`,
      label: ACTIONS[String(d.action)] ?? `${stageName(stage)} updated`,
      from: null,
      to: detail || null,
      kind: "note",
      topic: "Step activity",
    });
  }
  return out;
}

/** Every tracked change of one edit of the opportunity, in a fixed order. */
export function describeOpportunityChanges(
  changes: Record<string, RawChange> | null | undefined,
  lookups: OpportunityLookups,
): ChangeLine[] {
  const src = changes ?? {};
  const rank = (k: string) => { const i = FIELD_ORDER.indexOf(k); return i < 0 ? 999 : i; };
  const out: ChangeLine[] = [];
  for (const field of Object.keys(src).sort((a, b) => rank(a) - rank(b))) {
    const { from, to } = src[field] ?? { from: null, to: null };
    if (field === "step_details") { out.push(...stepLines(to)); continue; }
    if (field === "parked_at") {
      const what = blank(to) ? "Taken out of Later" : blank(from) ? "Moved to Later" : "Given a new date in Later";
      out.push({ field, label: "Opportunity", from: null, to: what, kind: "event", topic: "Later" });
      continue;
    }
    if (field === "needs_analysis") {
      const lines = needsLines(from, to);
      if (lines.length) out.push({ field, label: "Needs analysis details", from: null, to: null, kind: "lines", lines, topic: "Needs analysis" });
      continue;
    }
    const f = value(field, from, lookups), t = value(field, to, lookups);
    if (f === t) continue;
    out.push({ field, label: LABELS[field] ?? field, from: f, to: t, kind: "set" });
  }
  return out;
}

/** One move of the journey. */
export function describeStageMove(from: string, to: string, remarks: string | null): ChangeLine[] {
  return [{
    field: "stage", label: "Stage", from: stageName(from), to: stageName(to), kind: "set",
    note: remarks ? clip(remarks, 300) : null,
  }];
}

// ── Insurer quotes (lib/insurance/rfq), read from the audit log ─────────────

export function describeRfqEvent(action: string, after: Record<string, unknown> | null): ChangeLine[] {
  const a = after ?? {}, who = typeof a.insurer === "string" ? a.insurer : "";
  const names = Array.isArray(a.insurers) ? a.insurers.map(String).join(", ") : who;
  const line = (label: string, to: string | null = null): ChangeLine[] => [{ field: action, label, from: null, to: to ? clip(to, 200) : null, kind: "note", topic: "Insurer quotes" }];
  switch (action.slice("insurance_rfq.".length)) {
    case "create": return line(a.direct ? "Quotation entered" : a.renewalOf ? "Renewal RFQ raised" : "RFQ raised");
    case "update": return line(a.direct ? "Quotation edited" : "RFQ edited");
    case "offer": return line("Quotation made from the RFQ", names);
    case "file": return line("RFQ file added", a.name as string);
    case "delete": return line("RFQ deleted", a.rfqNo as string);
    case "asked": return line("Quote asked", names);
    case "reply": return a.status === "quoted" ? line("Quote received", `${who}, ${money(a.premium) ?? ""}`)
      : a.status === "declined" ? line("Insurer declined", who) : line("Insurer's reply removed", who);
    case "shared": return line("Comparison sent to the client", typeof a.to === "string" ? a.to : null);
    default: return [];
  }
}

// ── The opportunity's tasks (follow-ups, hand-offs, RTA check) ──────────────

const TASK_FIELDS: Record<string, string> = {
  title: "Task title",
  status: "Task status",
  priority: "Task priority",
  assignee_id: "Task assigned to",
  due_at: "Task due date",
  deleted_at: "Task",
};

/** A task put on someone's list because of this opportunity. `due` / `assigneeId` are what it was created with, when known. */
export function describeTaskCreated(
  task: { id: string; title: string; due?: unknown; assigneeId?: string | null },
  lookups: OpportunityLookups,
): ChangeLine[] {
  const who = task.assigneeId ? lookups.users.get(task.assigneeId) : null;
  const due = blank(task.due) ? null : formatDue(task.due);
  const facts = [due ? `due ${due}` : null, who ? `for ${who}` : null].filter(Boolean).join(", ");
  return [{
    field: `task:${task.id}`, label: "Task added", from: null, to: clip(task.title, 200), kind: "note",
    note: facts || null, topic: "Tasks",
  }];
}

/** What changed on one of those tasks. Only what the opportunity page already shows — no comments or remarks. */
export function describeTaskChanges(
  taskId: string,
  title: string,
  changes: Record<string, RawChange> | null | undefined,
  lookups: OpportunityLookups,
): ChangeLine[] {
  const shown = Object.fromEntries(Object.entries(changes ?? {}).filter(([k]) => k in TASK_FIELDS));
  const taskLookups: TimelineLookups = { users: lookups.users, records: new Map() };
  return describeChanges(shown, taskLookups).map((c) => ({
    ...c,
    field: `task:${taskId}:${c.field}`,
    label: TASK_FIELDS[c.field] ?? c.label,
    note: clip(title, 200),
    topic: "Tasks",
  }));
}
