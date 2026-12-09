/**
 * Find Duplicates — the search box (2026-12-02).
 *
 * Pure, shared by the page and its test. A group is shown when ANY of its
 * records matches; the whole group is then shown, so the operator can still
 * compare and merge it. What a typed value can mean:
 *
 *   • a NAME      — every word typed is part of the client's name, in any
 *                   order ("shah nimesh" finds "Mr. Nimesh C Shah"), case and
 *                   punctuation ignored;
 *   • a PAN       — a whole or partial PAN (4+ characters). The stored value
 *                   is searched as it is, so a minor's import key
 *                   "MINOR:<guardian PAN>:<NAME>" is found by the guardian's PAN;
 *   • a MOBILE    — with or without +91 / 91 / 0, spaces or dashes; compared on
 *                   the last ten digits (or the digits typed, from 4 up);
 *   • an EMAIL    — whole or part of the address.
 */

export type SearchableMember = {
  name: string | null;
  pan: string | null;
  phone: string | null;
  email: string | null;
};

const words = (s: string | null | undefined) =>
  String(s ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

/** The digits of a typed mobile number without the country code or trunk zero; null when it is not one. */
export function mobileDigits(q: string): string | null {
  const t = q.trim();
  if (!/^[+\d][\d\s\-().]*$/.test(t)) return null;
  let d = t.replace(/\D/g, "");
  if (d.length < 4) return null;
  if (t.startsWith("+") || d.length > 10) d = d.replace(/^(?:00)?91/, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d.length >= 4 ? d.slice(-10) : null;
}

/** Does this one record match the typed text? */
export function memberMatches(m: SearchableMember, query: string): boolean {
  const q = query.trim();
  if (!q) return true;

  // Name: every typed word appears in the name (any order).
  const qw = words(q);
  if (qw.length) {
    const nw = words(m.name).join(" ");
    if (qw.every((w) => nw.includes(w))) return true;
  }

  // PAN (also the guardian PAN inside a minor's key).
  const pq = q.toUpperCase().replace(/\s+/g, "");
  if (pq.length >= 4 && /^[A-Z0-9:]+$/.test(pq) && String(m.pan ?? "").toUpperCase().includes(pq)) return true;

  // Mobile.
  const md = mobileDigits(q);
  if (md) {
    const pd = String(m.phone ?? "").replace(/\D/g, "").slice(-10);
    if (pd && pd.includes(md)) return true;
  }

  // Email.
  const eq = q.toLowerCase();
  if (eq.length >= 3 && !/\s/.test(eq) && String(m.email ?? "").toLowerCase().includes(eq)) return true;

  return false;
}

/** The groups with at least one matching record (all of them when nothing is typed). */
export function filterGroups<G extends { members: SearchableMember[] }>(groups: G[], query: string): G[] {
  if (!query.trim()) return groups;
  return groups.filter((g) => g.members.some((m) => memberMatches(m, query)));
}

/** A family grouping is found by its name, words in any order. */
export function familyMatches(name: string | null, query: string): boolean {
  const qw = words(query);
  if (!qw.length) return true;
  const nw = words(name).join(" ");
  return qw.every((w) => nw.includes(w));
}
