/**
 * Sheet view — the columns of the Leads and Clients sheets: titles, choices,
 * and what is locked and why. Built on the server from what this viewer may
 * see and change; the grid only draws them.
 *
 * Plain module (no DB, no React).
 */
import { LEAD_SOURCE_OPTIONS, leadSourceLabel } from "@/lib/leads/sources";
import type { StageTone } from "@/lib/leads/stages";
import type { SheetColumn, SheetOption, SheetRow } from "./core";

export type SheetPerson = { id: string; name: string | null; email?: string | null };

/** People as choices. Two with the same name are told apart by their email. */
export function personOptions(people: readonly SheetPerson[]): SheetOption[] {
  const seen = new Map<string, number>();
  const nameOf = (p: SheetPerson) => (p.name ?? "").trim() || p.email || "Unnamed";
  for (const p of people) seen.set(nameOf(p).toLowerCase(), (seen.get(nameOf(p).toLowerCase()) ?? 0) + 1);
  return people.map((p) => {
    const n = nameOf(p);
    return { value: p.id, label: (seen.get(n.toLowerCase()) ?? 0) > 1 && p.email && p.email !== n ? `${n} (${p.email})` : n };
  });
}

/** The choices plus any value a record already holds that is no longer offered, so it still reads as something. */
export function withHeld(options: SheetOption[], held: Iterable<string>, label: (v: string) => string, tone?: (v: string) => StageTone | undefined): SheetOption[] {
  const out = [...options];
  for (const v of new Set(held)) {
    if (v && !out.some((o) => o.value === v)) out.push({ value: v, label: label(v), retired: true, ...(tone?.(v) ? { dot: tone(v) } : {}) });
  }
  return out;
}

const heldIn = (rows: readonly SheetRow[], key: string) => rows.map((r) => r.cells[key] ?? "");
const words = (v: string) => { const s = v.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };

/** The reasons the board's Lost dialog offers (its "Other" is free text here). */
export const LOST_REASONS = [
  "Not interested in mutual funds/investing",
  "Already has another advisor/distributor",
  "High fees/pricing concerns",
  "Unable to contact / invalid details",
  "No surplus for investment right now",
];

export function leadSheetColumns(a: {
  rows: readonly SheetRow[];
  stages: readonly { key: string; label: string; tone: StageTone }[];
  stageName: (stage: string) => string;
  stageTone: (stage: string) => StageTone | undefined;
  people: readonly SheetPerson[];
  personName: (id: string) => string;
  /** May this viewer give a lead to someone else? */
  canAssign: boolean;
}): SheetColumn[] {
  const stages: SheetOption[] = a.stages.map((s) => ({
    value: s.key,
    label: s.label,
    dot: s.tone,
    // The board asks for more than a stage here (a date, a PAN), so the sheet does not do it.
    ...(s.key === "meeting_scheduled" ? { blocked: "Schedule the meeting on the lead, it needs a date and time" } : {}),
    ...(s.key === "won_lead" ? { blocked: "Mark Won on the lead, it makes the client record" } : {}),
  }));
  return [
    { key: "name", title: "Lead", width: 190, kind: "text", needed: "Name is needed" },
    { key: "phone", title: "Mobile", width: 128, kind: "phone" },
    { key: "email", title: "Email", width: 210, kind: "email" },
    { key: "city", title: "City", width: 120, kind: "text" },
    { key: "stage", title: "Stage", width: 190, kind: "choice", needed: "Choose a stage", options: withHeld(stages, heldIn(a.rows, "stage"), a.stageName, a.stageTone) },
    { key: "nextFollowUpAt", title: "Next follow-up", width: 136, kind: "date", due: true },
    {
      key: "ownerId", title: "Relationship manager", width: 184, kind: "choice", person: true, keep: "Choose a person",
      options: withHeld(personOptions(a.people), heldIn(a.rows, "ownerId"), a.personName),
      ...(a.canAssign ? {} : { lock: "Only a manager can change the RM" }),
    },
    { key: "source", title: "Source", width: 142, kind: "choice", needed: "Choose a source", options: withHeld([...LEAD_SOURCE_OPTIONS], heldIn(a.rows, "source"), leadSourceLabel) },
    { key: "intendedAmount", title: "Expected amount", width: 144, kind: "money" },
    { key: "lostReason", title: "Lost reason", width: 190, kind: "text", free: true, options: LOST_REASONS.map((r) => ({ value: r, label: r })) },
    { key: "notes", title: "Notes", width: 240, kind: "long" },
    { key: "leadScore", title: "Lead score", width: 104, kind: "number", lock: "The CRM works out the lead score" },
    { key: "stageChangedAt", title: "In stage since", width: 132, kind: "date", lock: "The CRM sets this when the stage changes" },
  ];
}

const STATUSES: SheetOption[] = [
  { value: "active", label: "Active", dot: "emerald" },
  { value: "dormant", label: "Dormant", dot: "amber" },
  { value: "inactive", label: "Inactive", dot: "slate" },
  { value: "redemption_risk", label: "Redemption risk", dot: "rose" },
  { value: "closed", label: "Closed", dot: "slate" },
];
const SEGMENTS: SheetOption[] = ["HNI", "Affluent", "Retail", "NRI", "Corporate"].map((v) => ({ value: v, label: v }));
const FREQUENCIES: SheetOption[] = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "half_yearly", label: "Half-yearly" },
  { value: "annual", label: "Annual" },
];
const REGISTRAR = "Comes from the registrar files";

export type ClientColumnKey = "phone" | "email" | "pan" | "city" | "rmId" | "status" | "segmentTag" | "clientCategory" | "aum" | "activeSipAmount" | "kycStatus" | "riskProfile";

export function clientSheetColumns(a: {
  rows: readonly SheetRow[];
  people: readonly SheetPerson[];
  personName: (id: string) => string;
  canAssign: boolean;
  categories: readonly SheetOption[];
  categoryName: (code: string) => string;
  /** The firm sets categories by a rule (Settings → Masters → Client Categories). */
  categoryAuto: boolean;
  occupations: readonly string[];
  /** The columns this firm's licence shows. */
  allowed: (key: ClientColumnKey) => boolean;
}): SheetColumn[] {
  const cols: SheetColumn[] = [
    { key: "name", title: "Client", width: 200, kind: "text", needed: "Name is needed" },
    { key: "phone", title: "Mobile", width: 128, kind: "phone" },
    { key: "email", title: "Email", width: 210, kind: "email" },
    { key: "pan", title: "PAN", width: 122, kind: "pan", keep: "PAN cannot be cleared" },
    { key: "city", title: "City", width: 124, kind: "text" },
    {
      key: "rmId", title: "Relationship manager", width: 184, kind: "choice", person: true, keep: "Choose a person",
      options: withHeld(personOptions(a.people), heldIn(a.rows, "rmId"), a.personName),
      ...(a.canAssign ? {} : { lock: "Only a manager can change the RM" }),
    },
    { key: "status", title: "Status", width: 142, kind: "choice", needed: "Choose a status", options: withHeld(STATUSES, heldIn(a.rows, "status"), words) },
    { key: "segmentTag", title: "Segment", width: 118, kind: "choice", keep: "Choose a segment", options: withHeld(SEGMENTS, heldIn(a.rows, "segmentTag"), words) },
    {
      key: "reviewFrequency", title: "Review frequency", width: 148, kind: "choice",
      options: withHeld(FREQUENCIES, heldIn(a.rows, "reviewFrequency"), (v) => (v.startsWith("days:") ? `Every ${v.slice(5)} days` : words(v))),
    },
    { key: "nextReviewAt", title: "Next review", width: 132, kind: "date", due: true },
    { key: "occupation", title: "Occupation", width: 146, kind: "text", ...(a.occupations.length ? { free: true as const, options: a.occupations.map((o) => ({ value: o, label: o })) } : {}) },
    {
      key: "clientCategory", title: "Category", width: 130, kind: "choice", options: withHeld([...a.categories], heldIn(a.rows, "clientCategory"), a.categoryName),
      ...(a.categoryAuto ? { lock: "Set automatically from family AUM and SIP" } : {}),
    },
    { key: "aum", title: "AUM", width: 134, kind: "money", lock: REGISTRAR },
    { key: "activeSipAmount", title: "Monthly SIP", width: 122, kind: "money", lock: REGISTRAR },
    { key: "kycStatus", title: "KYC", width: 112, kind: "choice", options: withHeld([], heldIn(a.rows, "kycStatus"), words), lock: "Changed on the client's page, with proof" },
    { key: "riskProfile", title: "Risk profile", width: 132, kind: "choice", options: withHeld([], heldIn(a.rows, "riskProfile"), words), lock: "Changed only by a signed risk profile" },
  ];
  return cols.filter((c) => ["name", "reviewFrequency", "nextReviewAt", "occupation"].includes(c.key) || a.allowed(c.key as ClientColumnKey));
}
