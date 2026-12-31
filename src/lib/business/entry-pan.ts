/**
 * Business Entries → the client's PAN (2026-12-28, Akshar Invest): picking a
 * client fills a "PAN Card" box from their profile, the entry page shows it and
 * the export offers it as a field. Plain module, safe on both sides.
 *
 * The box may be typed in: where the client has no PAN, over the one filled in,
 * or for a typed name. Only a PAN that DIFFERS from the client's own is stored on
 * the entry (business_entries.pan); otherwise it is read from the client's record,
 * so a PAN added or corrected there shows on every entry, old ones too. Typing
 * here never changes the client's profile.
 */

export const ENTRY_PAN_FLAG = "businessEntryPan";
