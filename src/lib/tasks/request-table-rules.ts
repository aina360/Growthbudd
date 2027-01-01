/**
 * What the web's request table (components/tasks/RequestTable) asks beyond
 * request-lines, which the mobile app copies verbatim. Pure.
 */

import { policyTypeLabel } from "@/lib/insurance/book";
import { GENERAL_TYPES, LIFE_TYPES } from "@/lib/insurance/segment";
import type { RequestLine } from "./request-lines";
import { REQUEST_TYPE_BY_KEY } from "./request-types";

/** The insurance requests that ask which insurance it is (2026-12-07). */
const ASKS_INSURANCE_TYPE = new Set(["ins_quote", "ins_new_policy", "ins_policy_entry"]);
export const asksInsuranceType = (requestKey: string) => ASKS_INSURANCE_TYPE.has(requestKey);

/** A change asks what is on record now and what it becomes (2026-12-07). */
const OLD_NEW: Record<string, { old: string; new: string }> = {
  bank_change: { old: "Old bank details", new: "New bank details" },
  contact_change: { old: "Old address / contact", new: "New address / contact" },
  // The same two changes under a firm's own names (ownServiceList).
  nf_bank_details: { old: "Old bank details", new: "New bank details" },
  nf_address_change: { old: "Old address", new: "New address" },
};
export const asksOldNewDetails = (requestKey: string) => requestKey in OLD_NEW;
export const oldNewLabels = (requestKey: string) => OLD_NEW[requestKey];

/** The firm flag `sipStartDate`: a SIP registration row asks when the SIP starts
 *  (We Care Freedom Wealth, 2026-12-12). */
export const SIP_START_DATE_FLAG = "sipStartDate";
/** The firm flag `sipEntryDates`: a Business Entry's SIP line asks the SIP start date AND the
 *  SIP reminder date (Akshar Invest, 2026-12-21). Business Entries only; the New task form
 *  follows `sipStartDate` alone. */
export const SIP_ENTRY_DATES_FLAG = "sipEntryDates";
export const asksStartDate = (requestKey: string) => requestKey === "sip_registration" || requestKey === "fn_daily_sip";

/** The firm flag `taskPlatform`: a Financial row asks the platform it goes through, from the firm's
 *  own Platform list; the Business entry it books takes it (Investment Options, 2026-12-26). */
export const TASK_PLATFORM_FLAG = "taskPlatform";
export const PLATFORM_MAX = 80;
export const asksPlatform = (requestKey: string) => REQUEST_TYPE_BY_KEY[requestKey]?.category === "financial";

/** How the client pays for a Financial row (every firm, 2026-12-29). Asked only
 *  where the client's money comes in: a redemption, switch, STP, SWP or SIP stop
 *  pays nothing, and a mandate request is itself the way of paying. Optional. */
export type PaymentMode = "mandate" | "upi" | "cheque" | "rtgs_neft" | "netbanking";
export const PAYMENT_MODE_OPTIONS: [PaymentMode, string][] = [
  ["mandate", "Mandate"],
  ["upi", "UPI"],
  ["cheque", "Cheque"],
  ["rtgs_neft", "RTGS/NEFT"],
  ["netbanking", "Netbanking"],
];
const ASKS_PAYMENT_MODE = new Set([
  "purchase", "additional_purchase", "sip_registration", "sip_rejection_followup", "pms", "aif",
  "fn_equity_purchase", "fn_liquid_purchase", "fn_liquid_to_equity", "fn_sip_rejection_purchase", "fn_daily_sip", "fn_sif",
]);
export const asksPaymentMode = (requestKey: string) => ASKS_PAYMENT_MODE.has(requestKey);
export const paymentModeLabel = (mode: string) => PAYMENT_MODE_OPTIONS.find(([k]) => k === mode)?.[1] ?? mode;

/** The firm flag `taskTransactThrough`: a Financial row asks Transact Through, from this fixed
 *  list (We Care, 2026-12-31). Kept in the row's `platform`, so the Business entry it books takes it. */
export const TRANSACT_THROUGH_FLAG = "taskTransactThrough";
export const TRANSACT_THROUGH_OPTIONS: string[] = ["MFU", "NSE", "AMC", "CAMS", "KFintech", "Physical"];

/** A row as the web form stores it: request-lines' row, plus the insurance type
 *  (a policy type), a change's old and new details, a SIP's start date
 *  (YYYY-MM-DD) and the mode of payment. */
export type TableLine = RequestLine & { insuranceType?: string; oldDetails?: string; newDetails?: string; startDate?: string; preferredBank?: string; platform?: string; txnStatus?: StoredTxnStatus; paymentMode?: PaymentMode; /** In Business Entries; false: its entry was deleted or cancelled (lib/business/entry-on-status). */ booked?: boolean };

/** How a Financial row's transaction went (every firm, 2026-12-28). A row
 *  with nothing stored is Pending. */
export type TxnStatus = "pending" | "completed" | "rejected" | "started" | "in_process" | "link_sent" | "link_approved" | "link_not_approved" | "not_solved" | "business_entry";
export type StoredTxnStatus = Exclude<TxnStatus, "pending">;
export const TXN_STATUSES: [TxnStatus, string][] = [["pending", "Pending"], ["completed", "Completed"], ["rejected", "Rejected"]];
/** The firm flag `taskRowWorkStatuses`: a row also offers the steps in between (We Care,
 *  2026-12-31). For booking they all read like Pending; only Rejected keeps a row out. */
export const ROW_STATUSES_FLAG = "taskRowWorkStatuses";
export const ALL_TXN_STATUSES: [TxnStatus, string][] = [
  ["pending", "Pending"],
  ["started", "Started"],
  ["in_process", "In Process"],
  ["link_sent", "Link Sent"],
  ["link_approved", "Link Approved"],
  ["link_not_approved", "Link Not Approved"],
  ["not_solved", "Not Solved"],
  // Books the row (flag taskEntryOnStatus, lib/business/entry-on-status).
  ["business_entry", "Business Entry"],
  ["completed", "Completed"],
  ["rejected", "Rejected"],
];
export const TXN_STATUS_KEYS = ALL_TXN_STATUSES.map(([k]) => k) as [TxnStatus, ...TxnStatus[]];
export const STORED_TXN_STATUS_KEYS = TXN_STATUS_KEYS.filter((k) => k !== "pending") as [StoredTxnStatus, ...StoredTxnStatus[]];
export const txnStatusOf = (l: { txnStatus?: unknown }): TxnStatus => TXN_STATUS_KEYS.find((k) => k === l.txnStatus) ?? "pending";
export const txnStatusLabel = (s: TxnStatus) => ALL_TXN_STATUSES.find(([k]) => k === s)![1];
/** With those steps on, Started stands in for Pending (We Care, 2027-01-01): Pending is not offered,
 *  and a row with nothing stored reads Started. */
export const txnStatusShown = (more: boolean, held: TxnStatus): TxnStatus => (more && held === "pending" ? "started" : held);
/** What the dropdown offers; `entry`: also "Business Entry". A status the row already holds stays on offer. */
export const txnStatusChoices = (more: boolean, held: TxnStatus, entry = false): [TxnStatus, string][] => {
  const booked = (k: TxnStatus) => k === "business_entry";
  if (more) return ALL_TXN_STATUSES.filter(([k]) => k !== "pending" && (!booked(k) || entry || booked(held)));
  const few = entry ? ALL_TXN_STATUSES.filter(([k]) => booked(k) || TXN_STATUSES.some(([t]) => t === k)) : TXN_STATUSES;
  return few.some(([k]) => k === held) ? few : [...few, [held, txnStatusLabel(held)]];
};
/** A Financial request has one, and a Non-financial one where the firm has it so (`service`, flag
 *  taskServiceRowStatus); a row with no request chosen goes by the task's type. */
export const hasTxnStatus = (requestKey: string | undefined, taskCategory: string, service = false) => {
  const c = REQUEST_TYPE_BY_KEY[requestKey ?? ""]?.category ?? taskCategory;
  return c === "financial" || (service && c === "non_financial");
};
/** The rows that can be booked as business: a rejected transaction is not. */
export const bookableLines = <T extends { txnStatus?: unknown }>(lines: T[]): T[] => lines.filter((l) => l.txnStatus !== "rejected");

/** The dropdown: the policy form's own types, Life then General. */
export const INSURANCE_TYPE_GROUPS: Array<{ label: string; options: Array<[string, string]> }> = [
  { label: "Life", options: LIFE_TYPES.map((t): [string, string] => [t, policyTypeLabel(t)]) },
  { label: "General", options: GENERAL_TYPES.map((t): [string, string] => [t, policyTypeLabel(t)]) },
];

/** A firm with `redemptionOnlineOffline` must say Online or Offline on each redemption row. */
export function redemptionRouteProblem(l: Pick<RequestLine, "requestKey" | "mode">, i: number): string | null {
  if (l.requestKey !== "redemption" || l.mode === "online" || l.mode === "offline") return null;
  return `Row ${i + 1}: choose Online or Offline for the redemption.`;
}
