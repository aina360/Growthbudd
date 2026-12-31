/**
 * Business Entry choices a firm switches on (We Care Freedom Wealth,
 * 2026-12-29): the statuses None and Reject, the Transaction Type field, and no
 * Asset class box on a SIP line. Pure: safe for client components.
 */

import { isSipPause } from "./sip-pause";

export const ENTRY_STATUS_FLAG = "entryStatusNoneReject";
export const ENTRY_TXN_TYPE_FLAG = "entryTransactionType";
export const SIP_NO_ASSET_CLASS_FLAG = "sipNoAssetClass";

export const ENTRY_STATUS_LABEL: Record<string, string> = {
  none: "None",
  draft: "Draft",
  confirmed: "Confirmed",
  emailed: "Emailed",
  rejected: "Reject",
  cancelled: "Cancelled",
};
/** Offered only with ENTRY_STATUS_FLAG. */
const EXTRA_STATUSES = new Set(["none", "rejected"]);
export const isExtraStatus = (status: string | null | undefined) => EXTRA_STATUSES.has(status ?? "");
export const EXTRA_STATUS_REFUSAL = "That status is not switched on for your firm.";

/** The statuses a firm's pickers offer, in the list given. */
export const offeredStatuses = <T extends string>(all: readonly T[], extra: boolean): T[] =>
  all.filter((s) => extra || !EXTRA_STATUSES.has(s));

/** A rejected entry is not business: its SIPs are not booked and it is not emailed. */
export const isDeadStatus = (status: string | null | undefined) => status === "cancelled" || status === "rejected";

export const ENTRY_TRANSACTION_TYPES = ["physical", "online"] as const;
export type EntryTransactionType = (typeof ENTRY_TRANSACTION_TYPES)[number];
export const TRANSACTION_TYPE_LABEL: Record<EntryTransactionType, string> = { physical: "Physical", online: "Online" };

/** A redemption or a switch can be given in units, or as every unit held, instead of an amount. */
export const takesUnits = (txnType: string) => txnType === "redemption" || txnType === "switch";

/** A SIP, its top-up, stop or pause. */
export const isSipLine = (txnType: string, typeLabel?: string | null) =>
  txnType === "sip" || txnType === "sip_topup" || txnType === "sip_stop" || isSipPause(typeLabel);
