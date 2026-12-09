/**
 * The Opportunities board's columns — which journey stages each one holds.
 * Pure data, so the dashboard's metrics (lib/metrics/opportunities.ts) can use
 * the same grouping without importing the board's queries.
 *
 * The columns in INSURANCE_COLUMN_KEYS hold only the insurance journeys' steps
 * (flag "insuranceJourneys", stages.ts): a firm without the flag never sees them.
 */

export const BOARD_COLUMNS = [
  { key: "identified", label: "Need identified", stages: ["identified"] },
  { key: "ins_docs", label: "Documents", stages: ["gi_documents", "li_documents"] },
  { key: "discussion", label: "Discussion", stages: ["discussion"] },
  { key: "suitability", label: "Suitability", stages: ["suitability"] },
  { key: "ins_quote", label: "Quotation", stages: ["gi_quotation", "gi_review", "li_quotation"] },
  { key: "proposal", label: "Proposal shared", stages: ["proposal"] },
  { key: "accepted", label: "Client accepted", stages: ["accepted"] },
  {
    key: "processing", label: "Processing",
    stages: [
      "mf_transaction", "txn_review", "rta_check", "ins_proposal_form", "ins_underwriting", "ins_issued", "gen_executed",
      "gi_boe", "gi_payment", "gi_insurer", "li_submitted", "li_medicals", "li_decision",
    ],
  },
  { key: "ins_closing", label: "Policy issued — closing", stages: ["gi_verify", "gi_sent", "li_post_issue"] },
  // Not a journey step: an open opportunity the client asked to revisit later.
  { key: "later", label: "Later", stages: [] },
  { key: "won", label: "Won", stages: ["won"] },
  { key: "lost", label: "Lost", stages: ["lost"] },
] as const;
export type BoardColumnKey = (typeof BOARD_COLUMNS)[number]["key"];

/** The insurance journeys' own columns. */
export const INSURANCE_COLUMN_KEYS: ReadonlySet<string> = new Set(["ins_docs", "ins_quote", "ins_closing"]);

/** The columns a firm sees: the insurance ones only with its insurance journeys on. */
export const columnsFor = <T extends { key: string }>(cols: readonly T[], insuranceJourneys: boolean): T[] =>
  cols.filter((c) => insuranceJourneys || !INSURANCE_COLUMN_KEYS.has(c.key));

export const OPEN_COLUMNS = BOARD_COLUMNS.filter((c) => c.key !== "won" && c.key !== "lost");

export function columnOf(stageKey: string | null): BoardColumnKey {
  return BOARD_COLUMNS.find((c) => (c.stages as readonly string[]).includes(stageKey ?? ""))?.key ?? "identified";
}
