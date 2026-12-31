/** The RFQ page's rows: where each request stands, the tiles, the filters and the insurers' record. Pure. */

import { typeLabel, type RfqNature } from "./core";
import type { Priority } from "./form";

export type RfqRow = {
  opportunityId: string; rfqNo: string; client: string; policyType: string; nature: RfqNature; sumInsured: number | null;
  status: "open" | "won" | "lost"; lostReason: string | null; stage: string; ownerId: string | null; ownerName: string | null;
  createdOn: string; replyBy: string | null; quoteDueOn: string | null; validTill: string | null; sharedOn: string | null; later: boolean;
  renewalDueOn: string | null; oldPolicyNumber: string | null;
  /** What is insured, the cover asked for (a vehicle's IDV, else the sum insured) and the policy to open: the renewed one, else the old one. */
  risk?: string | null; wanted?: number | null; priority?: Priority; policyId?: string | null;
  quotes: Array<{ insurer: string; status: "awaited" | "quoted" | "declined"; asked: boolean; premium: number | null; recommended: boolean; days: number | null }>;
  /** The insurer the client chose. */
  chosen: string | null;
};

/** The opportunity's steps once the client has picked a quote: the policy is being made. */
export const AFTER_CHOICE: ReadonlySet<string> = new Set([
  "gi_boe", "gi_payment", "gi_insurer", "gi_verify", "gi_sent", "li_submitted", "li_medicals", "li_decision", "li_post_issue",
  "accepted", "ins_proposal_form", "ins_underwriting", "ins_issued", "won",
]);

export const COLUMNS = [
  { key: "draft", label: "Draft" }, { key: "sent", label: "Sent" }, { key: "replies", label: "Quotes received" },
  { key: "shared", label: "Quoted" }, { key: "policy", label: "Awaiting policy" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]["key"];

export function columnOf(r: Pick<RfqRow, "status" | "stage" | "sharedOn" | "quotes">): ColumnKey {
  if (r.status !== "open") return r.status;
  if (AFTER_CHOICE.has(r.stage)) return "policy";
  // Our pick is made, or the comparison has gone: it is ready for the client.
  if (r.sharedOn || r.quotes.some((q) => q.recommended)) return "shared";
  if (r.quotes.some((q) => q.status === "quoted")) return "replies";
  return r.quotes.some((q) => q.asked) ? "sent" : "draft";
}

/** The comparison still has to reach the client: how late is it? */
export function dueState(r: Pick<RfqRow, "status" | "stage" | "sharedOn" | "quoteDueOn" | "quotes" | "later">, today: string): "overdue" | "today" | "week" | "later" | null {
  if (!r.quoteDueOn || r.later || r.sharedOn || ["policy", "won", "lost"].includes(columnOf(r))) return null;
  if (r.quoteDueOn < today) return "overdue";
  if (r.quoteDueOn === today) return "today";
  return Date.parse(r.quoteDueOn) - Date.parse(today) <= 7 * 864e5 ? "week" : "later";
}

export function tilesOf(rows: readonly RfqRow[], today: string) {
  const n = (k: ColumnKey) => rows.filter((r) => columnOf(r) === k).length;
  const due = (k: string) => rows.filter((r) => dueState(r, today) === k).length;
  return { open: rows.filter((r) => r.status === "open").length, sent: n("sent"), replies: n("replies"), shared: n("shared"), policy: n("policy"), overdue: due("overdue"), today: due("today") };
}

export type RfqFilters = { q?: string; stage?: string[]; type?: string[]; nature?: string[]; priority?: string[]; owner?: string[]; due?: string; status?: string };

export function filterRows(rows: readonly RfqRow[], f: RfqFilters, today: string): RfqRow[] {
  const q = f.q?.trim().toLowerCase();
  // A closed step asked for by name shows closed ones without the status being changed too.
  const closed = f.stage?.some((s) => s === "won" || s === "lost");
  const status = f.status && ["won", "lost", "all"].includes(f.status) ? f.status : closed ? "all" : "open";
  return rows.filter((r) =>
    (status === "all" || r.status === status)
    && (!q || [r.client, r.rfqNo, r.oldPolicyNumber, r.risk, typeLabel(r.policyType), ...r.quotes.map((x) => x.insurer)].some((v) => v?.toLowerCase().includes(q)))
    && (!f.stage?.length || f.stage.includes(columnOf(r))) && (!f.type?.length || f.type.includes(r.policyType)) && (!f.nature?.length || f.nature.includes(r.nature))
    && (!f.priority?.length || f.priority.includes(r.priority ?? "medium")) && (!f.owner?.length || (r.ownerId != null && f.owner.includes(r.ownerId)))
    && (!f.due || (f.due === "now" ? ["overdue", "today"].includes(dueState(r, today) ?? "") : dueState(r, today) === f.due)));
}

export type InsurerRow = { insurer: string; asked: number; waiting: number; quoted: number; declined: number; days: number | null; chosen: number };

/** How each insurer answers: who is slow, who declines, whose quote the client takes. */
export function insurerRows(rows: readonly RfqRow[]): InsurerRow[] {
  const by = new Map<string, InsurerRow & { sum: number; timed: number }>();
  for (const r of rows) for (const q of r.quotes) {
    if (!q.asked) continue;
    const k = q.insurer.trim().toLowerCase();
    const x = by.get(k) ?? { insurer: q.insurer.trim(), asked: 0, waiting: 0, quoted: 0, declined: 0, days: null, chosen: 0, sum: 0, timed: 0 };
    x.asked++;
    if (q.status === "awaited") { if (r.status === "open") x.waiting++; } else x[q.status]++;
    if (q.days != null) { x.sum += q.days; x.timed++; }
    if (r.chosen && r.chosen.trim().toLowerCase() === k) x.chosen++;
    by.set(k, x);
  }
  return [...by.values()].map(({ sum, timed, ...x }) => ({ ...x, days: timed ? Math.round((sum / timed) * 10) / 10 : null })).sort((a, b) => b.asked - a.asked || a.insurer.localeCompare(b.insurer));
}
