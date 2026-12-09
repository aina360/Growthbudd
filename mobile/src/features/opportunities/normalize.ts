/**
 * Opportunities as the screens can draw them, whatever the server sends — an
 * older CRM build (no stepTasks / journey / stepDetails), a row whose stage the
 * app does not know, money as text ("125000.00"), a date that is not one.
 * Made safe here, once, so the card never dereferences what isn't there. A
 * null stays null: no expected value is "—", never ₹0.
 */

import { parseDate } from "../../lib/format";
import { OPPORTUNITY_PRODUCTS, type BoardKpis, type BoardRow, type OpportunityView, type Pipeline, type StageView } from "./api";

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
/** A number, or null for blank / non-numeric. "125000.00" → 125000. */
export const numOrNull = (v: unknown): number | null => {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const count = (v: unknown): number => Math.max(0, Math.round(numOrNull(v) ?? 0));
/** An ISO moment, or null when it is not a date. */
const isoOrNull = (v: unknown): string | null => {
  const d = parseDate(v as any);
  return d ? d.toISOString() : null;
};
/** A YYYY-MM-DD day (a date column may arrive as a full ISO moment), or null. */
export const dayOrNull = (v: unknown): string | null => {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = parseDate(v as any);
  return d ? d.toISOString().slice(0, 10) : null;
};
const words = (key: string) => key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const PIPELINES = new Set<Pipeline>(["mf", "insurance", "general"]);
const STATUSES = new Set(["open", "won", "lost"]);
const STAGE_STATUSES = new Set<StageView["status"]>(["done", "auto", "skipped", "current", "upcoming"]);

function productLabelOf(product: string | null, label: unknown): string {
  return str(label) ?? OPPORTUNITY_PRODUCTS.find((p) => p.key === product)?.label ?? (product ? words(product) : "Opportunity");
}
const keyName = (v: unknown): { key: string; name: string } | null => {
  if (!isObj(v)) return null;
  const key = str(v.key);
  return key ? { key, name: str(v.name) ?? words(key) } : null;
};

/** One opportunity (GET /api/opportunities/[id], a client's list, every write's answer). Null when it has no id. */
export function normalizeOpportunity(raw: unknown): OpportunityView | null {
  if (!isObj(raw) || !str(raw.id)) return null;
  const product = str(raw.product) ?? "other";
  const pipelineRaw = str(raw.pipeline) as Pipeline | null;
  const pipeline: Pipeline = pipelineRaw && PIPELINES.has(pipelineRaw) ? pipelineRaw : OPPORTUNITY_PRODUCTS.find((p) => p.key === product)?.pipeline ?? "general";
  const status = (STATUSES.has(String(raw.status)) ? raw.status : "open") as OpportunityView["status"];
  const stages: StageView[] = (Array.isArray(raw.stages) ? raw.stages : []).filter(isObj).filter((s: any) => str(s.key)).map((s: any) => ({
    key: s.key,
    name: str(s.name) ?? words(s.key),
    status: STAGE_STATUSES.has(s.status) ? s.status : "upcoming",
    note: str(s.note),
  }));
  const cur = isObj(raw.current) ? raw.current : {};
  const curKey = str(cur.key) ?? stages.find((s) => s.status === "current")?.key ?? "";
  const later = isObj(raw.later) && status === "open"
    ? (() => {
        const l = raw.later;
        const m = isObj(l.money) ? l.money : null;
        return {
          since: isoOrNull(l.since) ?? "",
          revisitOn: dayOrNull(l.revisitOn) ?? "",
          reason: str(l.reason),
          count: count(l.count),
          money: m ? { label: str(m.label) ?? "Money", amount: numOrNull(m.amount), expectedOn: dayOrNull(m.expectedOn) ?? "" } : null,
        };
      })()
    : null;
  const na = isObj(raw.needsAnalysis) ? raw.needsAnalysis : null;
  const journey = raw.journey === "ins_general" || raw.journey === "ins_life" ? raw.journey : null;
  const meeting = isObj(raw.meeting) && str(raw.meeting.id)
    ? { id: raw.meeting.id as string, at: isoOrNull(raw.meeting.at) ?? "", status: str(raw.meeting.status) ?? "", mode: str(raw.meeting.mode) }
    : null;
  const mode = raw.investmentMode === "sip" || raw.investmentMode === "lumpsum" ? raw.investmentMode : null;
  return {
    ...raw,
    id: raw.id,
    investorId: str(raw.investorId) ?? "",
    product,
    productLabel: productLabelOf(product, raw.productLabel),
    pipeline,
    status,
    expectedValue: numOrNull(raw.expectedValue),
    investmentMode: mode,
    source: str(raw.source) ?? "",
    ownerId: str(raw.ownerId),
    ownerName: str(raw.ownerName),
    notes: str(raw.notes),
    lostReason: str(raw.lostReason),
    revisitOn: dayOrNull(raw.revisitOn),
    followUpAt: isoOrNull(raw.followUpAt),
    later,
    createdAt: isoOrNull(raw.createdAt) ?? "",
    closedAt: isoOrNull(raw.closedAt),
    current: {
      key: curKey,
      name: str(cur.name) ?? (curKey ? words(curKey) : "—"),
      enteredAt: isoOrNull(cur.enteredAt) ?? "",
      slaDays: numOrNull(cur.slaDays),
      delayed: !!cur.delayed,
    },
    stages,
    next: keyName(raw.next),
    previous: keyName(raw.previous),
    gate: (Array.isArray(raw.gate) ? raw.gate : []).filter(isObj).map((g: any) => ({
      label: str(g.label) ?? "A step before this one",
      satisfied: !!g.satisfied,
      ...(str(g.hint) ? { hint: g.hint } : {}),
      ...(isObj(g.cta) && typeof g.cta.href === "string" ? { cta: { href: g.cta.href, label: str(g.cta.label) ?? "Open" } } : {}),
      ...(str(g.completeTaskId) ? { completeTaskId: g.completeTaskId } : {}),
    })),
    canSync: !!raw.canSync,
    meeting,
    stepTasks: (Array.isArray(raw.stepTasks) ? raw.stepTasks : []).filter(isObj).map((t: any) => ({
      stage: str(t.stage) ?? "",
      title: str(t.title) ?? "Task",
      assigneeName: str(t.assigneeName),
      dueAt: isoOrNull(t.dueAt),
    })),
    journey,
    stepDetails: isObj(raw.stepDetails) ? (raw.stepDetails as OpportunityView["stepDetails"]) : {},
    needsAnalysis: na
      ? {
          annualIncome: numOrNull(na.annualIncome), dependants: numOrNull(na.dependants), existingCover: numOrNull(na.existingCover),
          coverNeeded: numOrNull(na.coverNeeded), liabilities: numOrNull(na.liabilities), notes: str(na.notes),
        }
      : null,
  } as OpportunityView;
}

export const normalizeOpportunities = (raw: unknown): OpportunityView[] =>
  (Array.isArray(raw) ? raw : []).map(normalizeOpportunity).filter((o): o is OpportunityView => !!o);

/** One row of the module's board / list. */
export function normalizeBoardRow(raw: unknown): BoardRow | null {
  if (!isObj(raw) || !str(raw.id)) return null;
  const product = str(raw.product) ?? "other";
  const status = (STATUSES.has(String(raw.status)) ? raw.status : "open") as BoardRow["status"];
  const stageKey = str(raw.stageKey) ?? "";
  const later = status === "open" && isObj(raw.later) ? { revisitOn: dayOrNull(raw.later.revisitOn) ?? "", reason: str(raw.later.reason) } : null;
  // A row with no column sits where its status puts it (a closed one under Won / Lost).
  const column = str(raw.column) ?? (later ? "later" : status !== "open" ? status : "identified");
  return {
    ...raw,
    id: raw.id,
    investorId: str(raw.investorId) ?? "",
    investorName: str(raw.investorName) ?? "Client",
    product,
    productLabel: productLabelOf(product, raw.productLabel),
    status,
    expectedValue: numOrNull(raw.expectedValue),
    ownerName: str(raw.ownerName),
    stageKey,
    stageName: str(raw.stageName) ?? (stageKey ? words(stageKey) : ""),
    column,
    stageEnteredAt: isoOrNull(raw.stageEnteredAt),
    investmentMode: raw.investmentMode === "sip" || raw.investmentMode === "lumpsum" ? raw.investmentMode : null,
    delayed: !!raw.delayed,
    followUpAt: isoOrNull(raw.followUpAt),
    createdAt: isoOrNull(raw.createdAt) ?? "",
    closedAt: isoOrNull(raw.closedAt),
    lostReason: str(raw.lostReason),
    later,
  } as BoardRow;
}

/** GET /api/opportunities. A missing figure stays null — the ribbon shows "—", not 0. */
export function normalizeBoard(raw: unknown): { rows: BoardRow[]; kpis: { [K in keyof BoardKpis]: number | null } | null; canWork: boolean } {
  const r = isObj(raw) ? raw : {};
  const rows = (Array.isArray(r.rows) ? r.rows : []).map(normalizeBoardRow).filter((x): x is BoardRow => !!x);
  const k = isObj(r.kpis) ? r.kpis : null;
  const kpis = k
    ? {
        open: numOrNull(k.open), openValue: numOrNull(k.openValue), overdue: numOrNull(k.overdue), dueToday: numOrNull(k.dueToday),
        noFollowUp: numOrNull(k.noFollowUp), wonThisMonth: numOrNull(k.wonThisMonth), wonValueThisMonth: numOrNull(k.wonValueThisMonth),
        later: numOrNull(k.later), laterValue: numOrNull(k.laterValue), laterNext30: numOrNull(k.laterNext30),
      }
    : null;
  return { rows, kpis, canWork: !!r.canWork };
}
