/**
 * Zoho's own business-entry types, for a firm moving off Zoho CRM (We Care
 * Freedom Wealth, 2026-11-18). Each is offered in the entry form's Type
 * picklist for a firm with the "zohoImport" flag, and used by the Zoho MF
 * business import.
 *
 * A line keeps a STANDARD txn_type — that is what every dashboard, target and
 * report counts — and stores the Zoho value as business_entry_lines.type_label
 * (migration 0264). The standard type mirrors how Zoho itself totalled the
 * value, read from the firm's own export: Red. Done by Client and Transfer Out
 * were in Zoho's Total Redemption; Broker Code Change and Switch In in Total
 * Purchase; SIP Auto Stop in SIP Stop; Daily SIP in SIP Added. SIP Pause was in
 * neither, so it is "other" (not counted) — the firm's choice.
 *
 * Pure data: safe for client components.
 */

export type ZohoType = { label: string; txnType: string };

export const ZOHO_TYPES: ZohoType[] = [
  { label: "Red. Done by Client", txnType: "redemption" },
  { label: "Transfer Out from Our Code", txnType: "redemption" },
  { label: "Broker Code Change in Our Code", txnType: "lumpsum" },
  { label: "Switch In Our Code", txnType: "switch" },
  { label: "Daily SIP", txnType: "sip" },
  { label: "SIP Auto Stop", txnType: "sip_stop" },
  { label: "SIP Pause", txnType: "other" },
];

/**
 * Change of Broker: units the client already holds move to the firm's ARN.
 * Offered to every firm on mutual fund lines, kept the same way as a Zoho type
 * (a lumpsum with its own label), so it counts in business and targets like one
 * (the firm's choice, 2026-12-28).
 */
export const COB_TYPE: ZohoType = { label: "COB", txnType: "lumpsum" };

/**
 * SIF and SIF Redemption as a row's Type (the short form). The row is saved on a
 * SIF entry (moveSifLines), so it is SIF business; the label is how it reads.
 */
export const SIF_TYPES: ZohoType[] = [
  { label: "SIF", txnType: "lumpsum" },
  { label: "SIF Redemption", txnType: "redemption" },
];
export const isSifType = (typeLabel: string | null | undefined) => SIF_TYPES.some((t) => t.label === typeLabel);

/**
 * Weekly SIP as a row's Type (the short form, 2027-01-01): a SIP whose frequency
 * is weekly. Counts as a SIP everywhere; the Zoho write-back sends it as "SIP".
 */
export const WEEKLY_SIP_TYPE: ZohoType = { label: "Weekly SIP", txnType: "sip" };

/** Labels of a broker change: the registrar records no purchase for one. */
export const BROKER_CHANGE_LABELS: readonly string[] = [COB_TYPE.label, "Broker Code Change in Our Code"];

/** Picklist value for a Zoho type: "zoho:<label>". */
export const zohoValue = (label: string) => `zoho:${label}`;

export function zohoTypeFromValue(v: string): ZohoType | null {
  if (!v.startsWith("zoho:")) return null;
  const label = v.slice(5);
  return [COB_TYPE, WEEKLY_SIP_TYPE, ...SIF_TYPES, ...ZOHO_TYPES].find((t) => t.label === label) ?? null;
}

/** What a line's type reads as: its own label, else the standard one. */
export function lineTypeLabel(typeLabel: string | null | undefined, txnType: string, standard: (t: string) => string): string {
  return typeLabel?.trim() || standard(txnType);
}
