/**
 * The firm flag `taskEntryOnStatus` (We Care, 2027-01-01): a Financial task books nothing when it
 * is created. A row goes into Business Entries when its Status is set to "Business Entry", and
 * comes out again when it is moved back to an earlier step or rejected (Completed keeps it).
 * A row that is in Business Entries carries `booked`. Plain module, safe on both sides.
 */

import { REQUEST_TYPE_BY_KEY } from "@/lib/tasks/request-types";

export const ENTRY_ON_STATUS_FLAG = "taskEntryOnStatus";
/** One Delete button per row of the Business Entries list. */
export const ENTRY_ROW_DELETE_FLAG = "businessEntryRowDelete";
/** "Add scheme" under the last scheme of the entry form, not above the first. */
export const ENTRY_ADD_BELOW_FLAG = "businessEntryAddBelow";

/** May this request's Status offer "Business Entry"? Only one that books business. */
export const offersEntryStatus = (requestKey: string | undefined, forLead = false) =>
  !forLead && !!REQUEST_TYPE_BY_KEY[requestKey ?? ""]?.business;

type Obj = Record<string, unknown>;

export const entryIdsOf = (meta: unknown): string[] => {
  const m = (meta ?? {}) as Obj;
  return [...new Set([m.businessEntryId, ...(Array.isArray(m.businessEntryIds) ? m.businessEntryIds : [])].filter((x): x is string => typeof x === "string"))];
};

/** Does the status decide for this task? One whose entry was booked when it was created keeps the old rule. */
export const entryFollowsStatus = (flag: boolean, meta: unknown): boolean => {
  const m = (meta ?? {}) as Obj;
  return flag && (m.entryOnStatus === true || (!entryIdsOf(m).length && !m.businessEntryDropped));
};

/** Why a row set to "Business Entry" cannot be one, or null. */
export function entryStatusProblem(l: { requestKey?: string; schemeName?: string; investorId?: string; txnStatus?: unknown }, i: number, flag: boolean): string | null {
  if (l.txnStatus !== "business_entry") return null;
  if (!flag) return "The Business Entry status is not switched on for this firm.";
  if (!offersEntryStatus(l.requestKey)) return `Row ${i + 1}: this request does not make a Business entry.`;
  if (!l.investorId) return `Row ${i + 1}: a lead has no Business entry. Convert the lead first.`;
  if (!l.schemeName?.trim()) return `Row ${i + 1}: add the scheme first, then set Business Entry.`;
  return null;
}
