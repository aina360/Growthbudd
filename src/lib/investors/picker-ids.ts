/**
 * A client search result's identifiers — PAN and CAN under the name, so two
 * clients with the same name can be told apart (We Care, 2026-12-16; flag
 * `clientPickerIds`). Plain module, safe on both sides.
 *
 * The PAN is the client's OWN PAN (`ownPan`): an import key (`NOPAN:…`,
 * `MINOR:<guardian PAN>:<name>`) never shows, so a minor never shows the
 * guardian's PAN. The caller passes `showPan` = the firm's licence shows PAN.
 *
 * CAN = the NSE CAN on record, else the client codes list (ucc_codes, where
 * the Zoho import keeps "CAN/IIN No"); at most two, de-duplicated.
 */

import { ownPan } from "@/lib/investors/pan-display";

export const CLIENT_PICKER_IDS_FLAG = "clientPickerIds";

export type ClientPickerIds = { pan: string | null; can: string | null };

type Row = { pan?: string | null; nseCanCode?: string | null; uccCodes?: unknown };

export function clientPickerIds(row: Row, showPan: boolean): ClientPickerIds {
  const codes: string[] = [];
  const add = (v: unknown) => {
    const c = typeof v === "string" ? v.trim() : "";
    if (c && !codes.some((x) => x.toUpperCase() === c.toUpperCase())) codes.push(c);
  };
  add(row.nseCanCode);
  if (Array.isArray(row.uccCodes)) row.uccCodes.forEach(add);
  return {
    pan: showPan ? ownPan(row.pan) : null,
    can: codes.length ? codes.slice(0, 2).join(", ") : null,
  };
}
