/**
 * Which client a service request form is from. PURE — web-form.ts reads the
 * candidate rows (tests/service-request-match.test.ts).
 *
 * Mobile and email are the stronger evidence, the name second:
 *   1. one client has the email or mobile typed → that client;
 *   2. several share it (a family) → the one whose name was typed, else the one
 *      holding BOTH the email and the mobile;
 *   3. nobody has either → the one client with exactly that full name (any word
 *      order, honorifics ignored). A one-word name counts when it is the
 *      client's whole name (the firm's decision of 2026-12-04).
 * Anything still ambiguous stays unlinked: a wrong client is worse than none.
 */
import { nameMatchKey } from "@/lib/rta/client-match";

export type MatchCandidate = {
  id: string;
  rmId: string | null;
  name: string | null;
  nameAsPerPan: string | null;
  /** The typed email is this client's. */
  byEmail: boolean;
  /** The typed mobile is one of this client's numbers. */
  byPhone: boolean;
};

export type FormMatch = {
  id: string;
  rmId: string | null;
  byEmail: boolean;
  /** Neither mobile nor email matched — staff should confirm the person. */
  nameOnly: boolean;
};

const only = <T,>(list: T[]): T | null => (list.length === 1 ? list[0] : null);

export function pickFormClient(candidates: MatchCandidate[], typedName: string): FormMatch | null {
  const key = nameMatchKey(typedName);
  const words = key ? key.split(" ") : [];
  const keysOf = (c: MatchCandidate) => [nameMatchKey(c.name), nameMatchKey(c.nameAsPerPan)].filter(Boolean);
  const sameName = (c: MatchCandidate) => !!key && keysOf(c).includes(key);
  // "Asha Mehta" for "Asha R Mehta" — only ever to choose between people who share a contact.
  const hasWords = (c: MatchCandidate) =>
    words.length > 0 && keysOf(c).some((k) => { const set = new Set(k.split(" ")); return words.every((w) => set.has(w)); });

  const contact = candidates.filter((c) => c.byEmail || c.byPhone);
  const picked = contact.length
    ? only(contact) ?? only(contact.filter(sameName)) ?? only(contact.filter(hasWords)) ?? only(contact.filter((c) => c.byEmail && c.byPhone))
    : only(candidates.filter(sameName));
  if (!picked) return null;
  return { id: picked.id, rmId: picked.rmId, byEmail: picked.byEmail, nameOnly: !picked.byEmail && !picked.byPhone };
}
