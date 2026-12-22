/**
 * Every bank a client has, for a firm that picks one per transaction (firm flag
 * `preferredBankChoice`, lib/investors/bank-choice). The registrar files a bank
 * per FOLIO; the ordinary import keeps one and replaces the profile's list with
 * it. Here the file's banks and the ones already on the profile are all kept,
 * each account once.
 *
 * Pure.
 */
import type { RtaBank } from "./types";

const last4 = (s?: string | null) => (s ?? "").replace(/[^0-9a-z]/gi, "").slice(-4).toUpperCase();
const bankCode = (ifsc?: string | null) => (ifsc ?? "").trim().toUpperCase().slice(0, 4);
/** "HDFC BANK LTD." and "HDFC Bank" are one bank. */
const nameKey = (name?: string | null) =>
  (name ?? "").toUpperCase().replace(/\b(THE|BANK|LTD|LIMITED|OF)\b/g, "").replace(/[^A-Z0-9]/g, "");

/** The same account: the last four digits agree where both have them, and so
 *  does the bank (IFSC bank code, else the name). */
export function sameAccount(a: RtaBank, b: RtaBank): boolean {
  const x = last4(a.accountMasked);
  const y = last4(b.accountMasked);
  if (x && y && x !== y) return false;
  const i = bankCode(a.ifsc);
  const j = bankCode(b.ifsc);
  if (i && j) return i === j;
  return nameKey(a.bankName) === nameKey(b.bankName);
}

/** What `over` says, with its blanks filled from `under`. */
const fill = (under: RtaBank, over: RtaBank): RtaBank => ({
  bankName: over.bankName || under.bankName,
  accountMasked: over.accountMasked || under.accountMasked,
  ifsc: over.ifsc || under.ifsc,
  accountType: over.accountType || under.accountType,
});

/**
 * The file's banks first (so the first one stays the client's main bank, as
 * before), then every bank on the profile the file does not have. Nothing on
 * the profile is dropped; where both have an account, the file's details win.
 */
export function mergeBanks(fromFile: RtaBank[], onRecord: RtaBank[]): RtaBank[] {
  const out: RtaBank[] = [];
  for (const b of fromFile) {
    if (!b.bankName) continue;
    const at = out.findIndex((o) => sameAccount(o, b));
    if (at < 0) out.push({ ...b });
    else out[at] = fill(b, out[at]);
  }
  const inFile = out.length;
  const matched = new Set<number>();
  for (const b of onRecord) {
    if (!b.bankName && !b.accountMasked) continue;
    const at = out.findIndex((o, i) => i < inFile && !matched.has(i) && sameAccount(o, b));
    if (at < 0) out.push({ ...b });
    else {
      matched.add(at);
      out[at] = fill(b, out[at]);
    }
  }
  return out;
}
