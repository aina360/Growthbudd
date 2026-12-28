/**
 * Business Entries → the client's PAN (2026-12-28, Akshar Invest): picking a
 * client fills a "PAN Card" box from their profile, the entry page shows it and
 * the export offers it as a field. Plain module, safe on both sides.
 *
 * The PAN is never stored on the entry: it is always read from the client's
 * record, so a PAN added or corrected there shows on every entry, old ones too.
 */

export const ENTRY_PAN_FLAG = "businessEntryPan";
