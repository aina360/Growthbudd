/**
 * The client page's Business Entries card (2026-12-15): every Business Entry
 * booked for the client, with one button per TYPE OF TRANSACTION its lines hold
 * (SIP, Lumpsum, Switch …) and its count, plus All — the SIPs card's pattern.
 * Pure: the card and its test read it.
 *
 * An entry can hold lines of several types, so it counts under each of them
 * (the buttons can add up to more than "All").
 */

export const TXN_TYPE_LABEL: Record<string, string> = {
  sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", lumpsum: "Lumpsum", additional_purchase: "Additional Purchase",
  switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption", other: "Others",
};

/** The order the buttons come in; a firm's own label (Zoho's "Red. Done by Client") follows the standard ones. */
export const TXN_TYPE_ORDER = ["lumpsum", "additional_purchase", "sip", "sip_topup", "sip_stop", "switch", "stp", "swp", "redemption", "other"] as const;

export type EntryLine = { t: string; a: string | number | null; s?: string | null; f?: string | null };
export type EntryItem = { lines: readonly EntryLine[] | null };

/** What a line's type reads as: the standard word, else the firm's own label as typed. */
export const lineTypeLabel = (t: string | null | undefined): string => {
  const k = (t ?? "").trim();
  return TXN_TYPE_LABEL[k] ?? (k || "Others");
};

/** The distinct type labels an entry holds, in button order. */
export function entryTypes(e: EntryItem): string[] {
  return Array.from(new Set((e.lines ?? []).map((l) => lineTypeLabel(l.t))));
}

const rank = (label: string): number => {
  const i = TXN_TYPE_ORDER.findIndex((k) => TXN_TYPE_LABEL[k] === label);
  return i === -1 ? TXN_TYPE_ORDER.length : i;
};

/** One button per type that at least one entry holds, with the number of entries; ordered. */
export function typeCounts(entries: readonly EntryItem[]): { type: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries) for (const t of entryTypes(e)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type));
}

export function filterEntries<T extends EntryItem>(entries: readonly T[], filter: string): T[] {
  return filter === "all" ? [...entries] : entries.filter((e) => entryTypes(e).includes(filter));
}
