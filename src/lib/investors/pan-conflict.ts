/**
 * Do two client records carry PANs that say they are two different people?
 * (A merge or a folio move then needs the operator's explicit tick.)
 *
 * A minor with no PAN of their own is stored in the same column as an import key
 * — `MINOR:<guardian PAN>:<NAME>`, or `MINOR:<own PAN>` — and a key is not a
 * PAN. Compared as one, the same child's records (one under the mother's PAN,
 * one under the father's; or the old minor record beside the one made when they
 * turned major) always read as two people.
 *
 * With a key on either side the records are one person only when the full name
 * AND the date of birth are the same: siblings share a guardian and must keep
 * the warning.
 */
import { nameMatchKey } from "@/lib/rta/client-match";

export type PanIdentity = { pan: string | null; name: string | null; dob: string | null };

type Parsed = { own: string | null; guardian: string | null; isKey: boolean };

function parse(pan: string): Parsed {
  const guardian = /^MINOR:([^:]+):.+$/.exec(pan);
  if (guardian) return { own: null, guardian: guardian[1], isKey: true };
  const own = /^MINOR:([^:]+)$/.exec(pan);
  if (own) return { own: own[1], guardian: null, isKey: true };
  return { own: pan, guardian: null, isKey: false };
}

const norm = (pan: string | null) => (pan ?? "").trim().toUpperCase();

export function panConflict(a: PanIdentity, b: PanIdentity): boolean {
  const pa = norm(a.pan), pb = norm(b.pan);
  if (!pa || !pb || pa === pb) return false;
  const x = parse(pa), y = parse(pb);
  if (!x.isKey && !y.isKey) return true;
  const name = nameMatchKey(a.name);
  if (name.split(" ").length < 2 || name !== nameMatchKey(b.name)) return true;
  if (!a.dob || a.dob !== b.dob) return true;
  if (x.own && y.own) return x.own !== y.own;
  // A "PAN of their own" that the other record names as the guardian's is the
  // guardian's PAN, not the child's.
  return (!!x.own && x.own === y.guardian) || (!!y.own && y.own === x.guardian);
}

/** Is one of the two an import key for a minor? (Words the warning.) */
export const hasMinorKey = (...pans: Array<string | null>) => pans.some((p) => norm(p).startsWith("MINOR:"));
