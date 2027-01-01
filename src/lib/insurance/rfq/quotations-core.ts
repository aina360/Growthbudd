/** The Quotations page: what each client was offered and what they decided. The client's side of an RFQ. Pure. */

import type { RfqNature } from "./core";
import { AFTER_CHOICE } from "./list-core";

export type QuotationOption = { insurer: string; plan: string | null; premium: number; recommended: boolean };
export type QuotationRow = {
  opportunityId: string;
  /** The RFQ it came from; null when the quotes were entered on the opportunity's Quotation step. */
  rfqNo: string | null;
  /** Typed in as a quotation, with no RFQ. */
  direct?: boolean;
  client: string; policy: string; nature: RfqNature | null; sumInsured: number | null;
  status: "open" | "won" | "lost"; stage: string; stageName: string; lostReason: string | null; later: boolean;
  ownerId: string | null; ownerName: string | null;
  /** The client's own relationship manager. */
  rmId?: string | null; rmName?: string | null;
  sharedOn: string | null; validTill: string | null; closedOn: string | null; policyNumber: string | null;
  options: QuotationOption[];
  chosen: { insurer: string; premium: number | null } | null;
  /** Which version this is, and why the client turned it down (lib/insurance/issuance). */
  version: number; rejected: string | null;
  /** After the client's yes: what the policy waits for. */
  next: { text: string; on: string; step?: string } | null;
};

export const QUOTATION_COLUMNS = [
  { key: "draft", label: "Not sent" }, { key: "client", label: "With client" }, { key: "rejected", label: "Client said no" }, { key: "expired", label: "Expired" },
  { key: "approved", label: "Client approved" }, { key: "won", label: "Policy issued" }, { key: "lost", label: "Not taken" },
] as const;
export type QuotationKey = (typeof QUOTATION_COLUMNS)[number]["key"];

export function quotationStatus(r: Pick<QuotationRow, "status" | "stage" | "sharedOn" | "validTill"> & { rejected?: string | null }, today: string): QuotationKey {
  if (r.status !== "open") return r.status;
  if (AFTER_CHOICE.has(r.stage)) return "approved";
  if (r.rejected != null) return "rejected";
  if (r.validTill && r.validTill < today) return "expired";
  // "Quotation reviewed with client": they have it, however it reached them.
  return r.sharedOn || r.stage === "gi_review" ? "client" : "draft";
}

const ENDS_SOON_DAYS = 3;
/** With the client, and its rates run out within three days. */
export const endsSoon = (r: QuotationRow, today: string): boolean =>
  quotationStatus(r, today) === "client" && r.validTill != null && Date.parse(r.validTill) - Date.parse(today) <= ENDS_SOON_DAYS * 864e5;
const thisMonth = (r: QuotationRow, today: string) => r.closedOn?.slice(0, 7) === today.slice(0, 7);

/** What we suggested; with no suggestion marked, the lowest. */
export function offered(r: Pick<QuotationRow, "options">): { option: QuotationOption; suggested: boolean } | null {
  const pick = r.options.find((o) => o.recommended);
  if (pick) return { option: pick, suggested: true };
  const [low] = [...r.options].sort((a, b) => a.premium - b.premium);
  return low ? { option: low, suggested: false } : null;
}

export function quotationTiles(rows: readonly QuotationRow[], today: string) {
  const n = (k: QuotationKey) => rows.filter((r) => quotationStatus(r, today) === k).length;
  const decided = rows.filter((r) => r.status !== "open" && thisMonth(r, today)), won = decided.filter((r) => r.status === "won").length;
  return {
    draft: n("draft"), client: n("client"), soon: rows.filter((r) => endsSoon(r, today)).length, expired: n("expired"), approved: n("approved"),
    wonThisMonth: won, wonShare: decided.length ? Math.round((won / decided.length) * 100) : null,
  };
}

export type QuotationFilters = { q?: string; stage?: string[]; type?: string[]; nature?: string[]; owner?: string[]; rm?: string[]; valid?: string; closed?: string; status?: string; waits?: string[] };

export function filterQuotations(rows: readonly QuotationRow[], f: QuotationFilters, today: string): QuotationRow[] {
  const q = f.q?.trim().toLowerCase();
  // A closed step, or closed this month, asked for by name shows closed ones without the status being changed too.
  const closed = f.closed === "month" || f.stage?.some((s) => s === "won" || s === "lost");
  const status = f.status && ["won", "lost", "all"].includes(f.status) ? f.status : closed ? "all" : "open";
  return rows.filter((r) =>
    (status === "all" || r.status === status)
    && (!q || [r.client, r.rfqNo, r.policy, r.policyNumber, ...r.options.map((o) => o.insurer)].some((v) => v?.toLowerCase().includes(q)))
    && (!f.stage?.length || f.stage.includes(quotationStatus(r, today)))
    && (!f.type?.length || f.type.includes(r.policy))
    && (!f.nature?.length || (r.nature != null && f.nature.includes(r.nature)))
    && (!f.owner?.length || (r.ownerId != null && f.owner.includes(r.ownerId)))
    && (!f.rm?.length || (r.rmId != null && f.rm.includes(r.rmId)))
    && (!f.waits?.length || (r.next?.step != null && f.waits.includes(r.next.step)))
    && (f.valid !== "soon" || endsSoon(r, today))
    && (f.closed !== "month" || (r.status !== "open" && thisMonth(r, today))));
}
