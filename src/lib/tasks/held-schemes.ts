/**
 * Which of the client's OWN schemes a task request picks from. Pure.
 *
 *   redemption, additional purchase    schemes they hold units in
 *   SIP modification, SIP stop         their running SIPs
 *   SIP rejection follow-up            SIPs that bounced and are still open
 *
 * Every option carries its folio, so picking the scheme fills the folio. Every
 * other request (a new purchase, a new SIP …) searches the Scheme Master.
 */

export type HeldKind = "holding" | "sip" | "rejected_sip";

const KIND_OF_REQUEST: Record<string, HeldKind> = {
  redemption: "holding",
  additional_purchase: "holding",
  sip_modification: "sip",
  sip_stop: "sip",
  sip_rejection_followup: "rejected_sip",
};

export const heldKindOf = (requestKey: string): HeldKind | null => KIND_OF_REQUEST[requestKey] ?? null;

export type HeldScheme = {
  schemeName: string;
  folio: string;
  amcName: string;
  category: string;
  /** The SIP / bounced instalment amount; null for a holding. */
  amount: number | null;
  /** A running SIP's frequency. */
  frequency: string | null;
  /** When an instalment was rejected, YYYY-MM-DD. */
  date: string | null;
};

export type HeldSchemes = Record<HeldKind, HeldScheme[]>;

const clean = (s: string | null | undefined) => (s ?? "").trim();
const sameText = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();

/** Open positions of a valuation (the client page's test for "still held"), one per folio. */
export function holdingOptions(
  holdings: Array<{
    schemeName: string | null;
    schemeCode: string | null;
    amcName: string | null;
    folioNumber: string | null;
    folioNumbers: string[];
    netUnits: number;
    currentValue: number | null;
  }>,
): HeldScheme[] {
  return holdings
    .filter((h) => h.netUnits > 0.0005 || (h.currentValue ?? 0) > 0)
    .flatMap((h) => {
      const folios = h.folioNumbers.length ? h.folioNumbers : [h.folioNumber ?? ""];
      return folios.map((folio) => ({
        schemeName: clean(h.schemeName) || clean(h.schemeCode),
        folio: clean(folio),
        amcName: clean(h.amcName),
        category: "",
        amount: null,
        frequency: null,
        date: null,
      }));
    });
}

/**
 * Drop unnamed and repeated rows and sort by scheme. Two SIPs of one scheme and
 * folio stay apart when their amounts differ; for a bounced SIP only the first
 * of each scheme and folio is kept, so pass the newest first.
 */
export function uniqueHeld(rows: HeldScheme[], kind: HeldKind): HeldScheme[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      if (!clean(r.schemeName)) return false;
      const key = [r.schemeName, r.folio, kind === "sip" ? r.amount : ""].join("|").toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.schemeName.localeCompare(b.schemeName) || a.folio.localeCompare(b.folio));
}

/** The option a row's scheme and folio stand for; -1 when the scheme is not one of them. */
export function matchHeld(options: HeldScheme[], schemeName: string, folio: string): number {
  if (!clean(schemeName)) return -1;
  const exact = options.findIndex((o) => sameText(o.schemeName, schemeName) && sameText(o.folio, folio));
  return exact >= 0 ? exact : options.findIndex((o) => sameText(o.schemeName, schemeName));
}
