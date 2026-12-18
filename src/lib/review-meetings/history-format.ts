/**
 * The meeting Timeline's wording. Pure: no database, no React
 * (tests/meeting-history.test.ts). Turns the rows of migration 0380 into the same
 * lines the task, opportunity and client Timelines draw.
 */
import { formatDay, formatInstant, type ChangeLine, type RawChange } from "@/lib/tasks/history-format";

export type MeetingLookups = {
  /** user id → name */
  users: Map<string, string>;
  /** client / lead / family id → name */
  records: Map<string, string>;
};

const FIELD_ORDER = [
  "status", "meeting_date", "duration_minutes", "meeting_mode", "location_or_link", "subject", "meeting_type", "category",
  "investor_id", "lead_id", "with_name", "family_id", "rm_id", "attendees", "discussion_points", "meeting_notes",
  "outcome", "outcome_notes", "action_items", "next_review_date", "reschedule_reason", "parent_meeting_id", "attachments",
];

const LABELS: Record<string, string> = {
  status: "Status",
  meeting_date: "Date & Time",
  duration_minutes: "Duration",
  meeting_mode: "Mode",
  location_or_link: "Location / Link",
  subject: "Subject",
  meeting_type: "Meeting Type",
  category: "Category",
  investor_id: "Client",
  lead_id: "Lead",
  with_name: "Meeting With",
  family_id: "Family",
  rm_id: "RM",
  discussion_points: "Discussion Points",
  meeting_notes: "Meeting Notes",
  outcome: "Outcome",
  outcome_notes: "Outcome Notes",
  next_review_date: "Next Review Date",
  reschedule_reason: "Reschedule Reason",
  parent_meeting_id: "Follow-up Of",
};

const STATUS: Record<string, string> = {
  scheduled: "Scheduled", confirmed: "Confirmed", in_progress: "In progress", completed: "Completed",
  rescheduled: "Rescheduled", cancelled: "Cancelled", no_show: "No-show",
};
const MODE: Record<string, string> = { office: "Office", client_place: "Client place", online: "Online", phone: "Phone" };
const CATEGORY: Record<string, string> = { review: "Review", new: "New meeting", follow_up: "Follow-up" };
const OUTCOME: Record<string, string> = {
  ready: "Ready to proceed", more_info: "Wants more information", not_ready: "Not ready now", not_interested: "Not interested", no_show: "No-show",
};

const blank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
const humanise = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const clip = (s: string, max = 240) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
};

function value(field: string, v: unknown, lookups: MeetingLookups): string | null {
  if (blank(v)) return null;
  switch (field) {
    case "status": return STATUS[String(v)] ?? humanise(String(v));
    case "meeting_mode": return MODE[String(v)] ?? humanise(String(v));
    case "category": return CATEGORY[String(v)] ?? humanise(String(v));
    case "outcome": return OUTCOME[String(v)] ?? humanise(String(v));
    case "meeting_type": return humanise(String(v));
    case "meeting_date": return formatInstant(v) ?? String(v);
    case "next_review_date": return formatDay(v) ?? String(v);
    case "duration_minutes": return /^\d+$/.test(String(v)) ? `${v} minutes` : String(v);
    case "rm_id": return lookups.users.get(String(v)) ?? "a removed user";
    case "investor_id": case "lead_id": case "family_id":
      return lookups.records.get(String(v)) ?? "a record that is no longer available";
    case "parent_meeting_id": return "an earlier meeting";
    default: return clip(String(v));
  }
}

type Attendee = { name?: string | null; kind?: string | null };
const KIND: Record<string, string> = { user: "team member", client: "client", lead: "lead", guest: "guest" };
const who = (a: Attendee) => `${a.name?.trim() || "Unnamed"}${a.kind && KIND[a.kind] ? ` (${KIND[a.kind]})` : ""}`;

function attendeeLines(from: unknown, to: unknown): string[] {
  const a = (Array.isArray(from) ? from : []) as Attendee[];
  const b = (Array.isArray(to) ? to : []) as Attendee[];
  const key = (x: Attendee) => `${x.kind ?? ""}|${(x.name ?? "").trim().toLowerCase()}`;
  const had = new Set(a.map(key)), has = new Set(b.map(key));
  return [
    ...b.filter((x) => !had.has(key(x))).map((x) => `Added ${who(x)}`),
    ...a.filter((x) => !has.has(key(x))).map((x) => `Removed ${who(x)}`),
  ];
}

type Item = { title?: string | null; assigneeId?: string | null; dueAt?: string | null };
const item = (i: Item, lookups: MeetingLookups) => {
  const extra = [
    i.assigneeId ? lookups.users.get(i.assigneeId) ?? "a removed user" : null,
    i.dueAt ? `due ${formatDay(String(i.dueAt).slice(0, 10)) ?? i.dueAt}` : null,
  ].filter(Boolean);
  return `“${clip(i.title ?? "Untitled", 80)}”${extra.length ? ` — ${extra.join(", ")}` : ""}`;
};

function actionItemLines(from: unknown, to: unknown, lookups: MeetingLookups): string[] {
  const a = (Array.isArray(from) ? from : []) as Item[];
  const b = (Array.isArray(to) ? to : []) as Item[];
  const title = (x: Item) => (x.title ?? "").trim().toLowerCase();
  const out: string[] = [];
  const before = new Map(a.map((x) => [title(x), x]));
  const after = new Map(b.map((x) => [title(x), x]));
  for (const [t, x] of after) {
    const old = before.get(t);
    if (!old) out.push(`Added ${item(x, lookups)}`);
    else if ((old.assigneeId ?? null) !== (x.assigneeId ?? null) || (old.dueAt ?? null) !== (x.dueAt ?? null)) {
      out.push(`Changed ${item(x, lookups)}`);
    }
  }
  for (const [t, x] of before) if (!after.has(t)) out.push(`Removed ${item(x, lookups)}`);
  return out;
}

function fileLines(from: unknown, to: unknown): string[] {
  const a = (Array.isArray(from) ? from : []).map(String);
  const b = (Array.isArray(to) ? to : []).map(String);
  return [
    ...b.filter((x) => !a.includes(x)).map((x) => `Added “${clip(x, 80)}”`),
    ...a.filter((x) => !b.includes(x)).map((x) => `Removed “${clip(x, 80)}”`),
  ];
}

/** Every tracked change of one edit, in a fixed, readable order. */
export function describeMeetingChanges(changes: Record<string, RawChange> | null | undefined, lookups: MeetingLookups): ChangeLine[] {
  const src = changes ?? {};
  const rank = (k: string) => { const i = FIELD_ORDER.indexOf(k); return i < 0 ? 999 : i; };
  const out: ChangeLine[] = [];
  for (const field of Object.keys(src).sort((x, y) => rank(x) - rank(y))) {
    const { from, to } = src[field] ?? { from: null, to: null };
    if (field === "attendees" || field === "action_items" || field === "attachments") {
      const lines = field === "attendees" ? attendeeLines(from, to)
        : field === "action_items" ? actionItemLines(from, to, lookups)
        : fileLines(from, to);
      const label = field === "attendees" ? "Attendees" : field === "action_items" ? "Action Items" : "Attachments";
      if (lines.length) out.push({ field, label, from: null, to: null, kind: "lines", lines });
      continue;
    }
    const f = value(field, from, lookups), t = value(field, to, lookups);
    if (f === t) continue;
    out.push({ field, label: LABELS[field] ?? humanise(field), from: f, to: t, kind: "set" });
  }
  return out;
}
