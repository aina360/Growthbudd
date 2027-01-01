/**
 * Business Entry choices a firm switches on (We Care Freedom Wealth,
 * 2026-12-29): the statuses None and Reject, the Transaction Type field, and no
 * Asset class box on a SIP line. Pure: safe for client components.
 */

import { isSipPause } from "./sip-pause";
import { isSifType } from "./zoho-types";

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

/** A new entry's status: Confirmed at a firm with these choices (We Care, 2027-01-01), else Draft. */
export const newEntryStatus = (extra: boolean) => (extra ? "confirmed" : "draft");

/** A rejected entry is not business: its SIPs are not booked and it is not emailed. */
export const isDeadStatus = (status: string | null | undefined) => status === "cancelled" || status === "rejected";

export const ENTRY_TRANSACTION_TYPES = ["physical", "online"] as const;
export type EntryTransactionType = (typeof ENTRY_TRANSACTION_TYPES)[number];
export const TRANSACTION_TYPE_LABEL: Record<EntryTransactionType, string> = { physical: "Physical", online: "Online" };

/** The Business Type box (We Care, 2027-01-01). The labels are Zoho's own words, which the write-back sends. */
export const ENTRY_BUSINESS_TYPE_FLAG = "entryBusinessType";
export const ENTRY_BUSINESS_TYPES = ["liquid", "equity", "liquid_to_equity"] as const;
export type EntryBusinessType = (typeof ENTRY_BUSINESS_TYPES)[number];
export const BUSINESS_TYPE_LABEL: Record<EntryBusinessType, string> = {
  liquid: "Liquid",
  equity: "Equity",
  liquid_to_equity: "Liquid to Equity",
};
/** The label of a stored value, as SQL, for the list column and the export. */
export const businessTypeSql = (column: string) =>
  `CASE ${column} ${ENTRY_BUSINESS_TYPES.map((v) => `WHEN '${v}' THEN '${BUSINESS_TYPE_LABEL[v]}'`).join(" ")} END`;

/** A redemption or a switch can be given in units, or as every unit held, instead of an amount. */
export const takesUnits = (txnType: string) => txnType === "redemption" || txnType === "switch";

/** A SIP, its top-up, stop or pause. */
export const isSipLine = (txnType: string, typeLabel?: string | null) =>
  txnType === "sip" || txnType === "sip_topup" || txnType === "sip_stop" || isSipPause(typeLabel);

/**
 * We Care's shorter Business Entry (2026-12-31): no Asset class box, no
 * one-time SIP, a shorter Type list with SIF and SIF Redemption in it.
 */
export const ENTRY_SHORT_FORM_FLAG = "entryShortForm";
/** The Associate Name box (the list is under Settings → Dropdown options). */
export const ENTRY_ASSOCIATE_FLAG = "entryAssociateName";

/** Not offered on the short form. A line that already holds one keeps it. */
const SHORT_FORM_HIDDEN = new Set(["additional_purchase", "sip_topup", "other", "switch", "stp", "swp"]);
export const offersTxnType = (short: boolean, txnType: string) => !short || !SHORT_FORM_HIDDEN.has(txnType);

/**
 * The short form asks no Frequency on a plain SIP: it is monthly, and a daily or
 * weekly one is its own Type. A line already holding another keeps the box.
 */
export const asksFrequency = (short: boolean, txnType: string, typeLabel: string | null | undefined, frequency: string | null | undefined) =>
  !(short && txnType === "sip" && !typeLabel && (!frequency || frequency === "monthly"));

/** The frequency a row takes when its Type changes; undefined leaves it as it was. */
export function frequencyOnTypeChange(short: boolean, from: string, txnType: string, typeLabel: string): string | undefined {
  if (typeLabel === "Daily SIP") return "daily";
  if (typeLabel === "Weekly SIP") return "weekly";
  // Leaving one of those, or picking a plain SIP on the short form, drops what was there.
  if (from === "Daily SIP" || from === "Weekly SIP") return "";
  return short && txnType === "sip" && !typeLabel ? "" : undefined;
}

/**
 * A SIF or SIF Redemption row typed among mutual fund schemes is SIF business:
 * it is saved on the SIF entry, so every SIF figure counts it. A product left
 * with no rows of its own is dropped.
 */
export function moveSifLines<L extends { typeLabel: string }>(parts: Array<{ pt: string; cleaned: L[] }>) {
  const moved = parts.filter((p) => p.pt !== "sif").flatMap((p) => p.cleaned.filter((l) => isSifType(l.typeLabel)));
  if (!moved.length) return parts;
  const out = parts.map((p) => ({
    pt: p.pt,
    cleaned: p.pt === "sif" ? [...p.cleaned, ...moved] : p.cleaned.filter((l) => !isSifType(l.typeLabel)),
  }));
  if (!out.some((p) => p.pt === "sif")) out.push({ pt: "sif", cleaned: moved });
  return out.filter((p) => p.cleaned.length > 0);
}
