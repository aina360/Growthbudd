/**
 * Family proposals: whose line is whose — PURE (builder, server, PDF).
 *
 * A family proposal may name the member each line is for (`memberId`, with the
 * name the server wrote). A line that names nobody is the family head's, as
 * every line was before. Holdings, running SIPs, tax and the risk check then
 * belong to that member, never to the head by default.
 */

import type { ProposalSnapshot, HeldScheme } from "./snapshot";

/** Everyone a proposal's lines are about: the recipient (or family head) and the members named. */
export type ProposalPeople = {
  main: ProposalSnapshot | null;
  /** By investor id. Null when that member's record could not be read. */
  members: Record<string, ProposalSnapshot | null>;
};

export const memberIdOf = (it: any): string | null => (typeof it?.memberId === "string" && it.memberId ? it.memberId : null);
export const memberNameOf = (it: any): string | null => (memberIdOf(it) && String(it.memberName ?? "").trim()) || null;

/** The members the lines name, each once. */
export function lineMemberIds(items: any[]): string[] {
  return [...new Set((items ?? []).map(memberIdOf).filter((x): x is string => !!x))];
}

/** Two or more people on the lines, or a named one beside unnamed lines: worth showing who is who. */
export function namesMembers(items: any[]): boolean {
  return (items ?? []).some((it) => !!memberNameOf(it));
}

/** The snapshot a line is judged against. */
export function snapshotFor(it: any, people: ProposalPeople): ProposalSnapshot | null {
  const id = memberIdOf(it);
  if (!id || id === people.main?.subjectId) return people.main;
  return people.members[id] ?? null;
}

/** The risk rule a line is judged against (the firm's own band when it has one). */
export function riskRuleFor(it: any, people: ProposalPeople): string | null {
  const s = snapshotFor(it, people);
  return s?.risk.ruleProfile ?? s?.risk.category ?? null;
}

/** The people the lines touch — the recipient alone when no line names a member. */
export function peopleOnLines(items: any[], people: ProposalPeople): ProposalSnapshot[] {
  const ids = lineMemberIds(items);
  if (!ids.length) return people.main ? [people.main] : [];
  const out = new Map<string, ProposalSnapshot>();
  for (const it of items) {
    const s = snapshotFor(it, people);
    if (s) out.set(s.subjectId, s);
  }
  return [...out.values()];
}

/** The holdings of everyone the lines touch, added up. Null when nobody has any on record. */
export function heldTogether(items: any[], people: ProposalPeople): { allocation: Record<string, number>; schemes: Array<HeldScheme & { memberId?: string }> } | null {
  const snaps = peopleOnLines(items, people).filter((s) => s.holdings);
  if (!snaps.length) return null;
  const allocation: Record<string, number> = {};
  const schemes: Array<HeldScheme & { memberId?: string }> = [];
  for (const s of snaps) {
    for (const [k, v] of Object.entries(s.holdings!.allocation)) allocation[k] = (allocation[k] ?? 0) + v;
    for (const h of s.holdings!.schemes) schemes.push({ ...h, memberId: s.subjectId });
  }
  return { allocation, schemes };
}

/** Lines in the order of the people they are for, keeping each line's own number. */
export function groupByMember<T>(items: T[]): Array<{ name: string | null; rows: Array<{ item: T; index: number }> }> {
  const groups = new Map<string, { name: string | null; rows: Array<{ item: T; index: number }> }>();
  items.forEach((item, index) => {
    const key = memberIdOf(item) ?? "";
    const g = groups.get(key) ?? { name: memberNameOf(item), rows: [] };
    g.rows.push({ item, index });
    groups.set(key, g);
  });
  return [...groups.values()];
}
