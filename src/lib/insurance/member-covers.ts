/**
 * Each insured member's cover details, entered on the member's own card — for
 * the firm whose members come from the Client list (insured-members.ts).
 *
 * Nothing new is stored: the cover lines stay in `details.sumInsuredCovers`
 * (`{ memberName, cover, sumInsured, cb, cbAmount, limit }`) and the optional
 * covers in `details.optionalCovers` (`{ member, [coverName]: value }`), so a
 * saved policy and a document read by upload show up unchanged. A row belongs
 * to a member by NAME; one that matches nobody is kept and listed apart.
 *
 * Plain module — imported by "use client" forms and tests.
 */
import { cellText } from "@/lib/insurance/extra-fields";
import {
  MEMBER_KEYS, coverColumns, coverRowMember, normalizeCovers, type CoverRow,
} from "@/lib/insurance/optional-covers";

type Row = Record<string, unknown>;

const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "master", "dr", "shri", "smt", "kum"]);
const plain = (name: unknown) => cellText(name).toLowerCase().replace(/\s+/g, " ").trim();
/** Any word order, honorifics and punctuation dropped. */
const loose = (name: unknown) =>
  plain(name).replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w && !HONORIFICS.has(w)).sort().join(" ");

/** The member a name stands for (the first of that name), or -1. */
export function memberIndexOf(names: string[], name: unknown): number {
  const wanted = plain(name);
  if (!wanted) return -1;
  const exact = names.findIndex((n) => plain(n) === wanted);
  if (exact >= 0) return exact;
  const key = loose(name);
  const hits = names.flatMap((n, i) => (key && loose(n) === key ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

const lineName = (r: Row) => cellText(r.memberName ?? r.member);

// ── Sum insured & cover details ──────────────────────────────────────────

/** Member `i`'s cover lines, each with its place in the stored list. */
export const coverLinesOf = (lines: Row[], names: string[], i: number): { line: Row; at: number }[] =>
  lines.flatMap((line, at) => (memberIndexOf(names, lineName(line)) === i ? [{ line, at }] : []));

export const splitCoverLines = (lines: Row[], names: string[]) => ({
  owned: lines.filter((r) => memberIndexOf(names, lineName(r)) >= 0),
  others: lines.filter((r) => memberIndexOf(names, lineName(r)) < 0),
});

/** Type into line `at`; with none yet, the member's first line is made. */
export function setCoverLine(lines: Row[], at: number | null, memberName: string, key: string, value: string): Row[] {
  if (at == null) return value === "" ? lines : [...lines, { memberName, [key]: value }];
  return lines.map((r, i) => (i === at ? { ...r, [key]: value } : r));
}

const amount = (v: unknown) => {
  const text = cellText(v).replace(/[₹,\s]/g, "");
  return text === "" ? null : Number(text);
};

/**
 * On an Individual policy the member's own "Sum insured" is the figure, so the
 * first cover line does not ask it again — unless it already holds another one.
 */
export const asksCoverSum = (individual: boolean, lineNo: number, line: Row | undefined, member: Row): boolean => {
  if (!individual || lineNo > 0) return true;
  const own = amount(line?.sumInsured);
  return own != null && own !== amount(member.sumInsured);
};

// ── Optional covers ──────────────────────────────────────────────────────

/** Each member's row (the first that names them), and the rows nobody owns. */
export function splitOptionalCovers(rows: CoverRow[], names: string[]) {
  const matrix = normalizeCovers(rows);
  const byMember = new Map<number, CoverRow>();
  const others: CoverRow[] = [];
  for (const r of matrix) {
    const i = memberIndexOf(names, coverRowMember(r));
    if (i >= 0 && !byMember.has(i)) byMember.set(i, r);
    else others.push(r);
  }
  return { matrix, byMember, others, covers: coverColumns(matrix) };
}

export function setOptionalCover(rows: CoverRow[], names: string[], i: number, cover: string, value: string): CoverRow[] {
  const { matrix, byMember } = splitOptionalCovers(rows, names);
  const mine = byMember.get(i);
  if (!mine) return [...matrix, { member: names[i], [cover]: value }];
  return matrix.map((r) => (r === mine ? { ...r, [cover]: value } : r));
}

/** A new cover for everyone: each named member gets a row to hold it. */
export function addOptionalCover(rows: CoverRow[], names: string[]): CoverRow[] {
  const { matrix, byMember, covers } = splitOptionalCovers(rows, names);
  let name = "New cover";
  for (let n = 2; covers.includes(name); n++) name = `New cover ${n}`;
  const missing = names.flatMap((member, i) =>
    member && !byMember.has(i) && memberIndexOf(names, member) === i ? [{ member }] : []);
  return [...matrix, ...missing].map((r) => ({ ...r, [name]: "" }));
}

/** Rename a cover in place. A blank name, or one already used, changes nothing. */
export function renameOptionalCover(rows: CoverRow[], from: string, to: string): CoverRow[] {
  const matrix = normalizeCovers(rows);
  const next = to.trim();
  if (!next || next === from || MEMBER_KEYS.has(next) || coverColumns(matrix).includes(next)) return rows;
  return matrix.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k === from ? next : k, v])));
}

export function removeOptionalCover(rows: CoverRow[], name: string): CoverRow[] {
  const next = normalizeCovers(rows).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== name)));
  // With no cover left there is nothing for a row to say.
  return coverColumns(next).length ? next : [];
}

// ── The member changes ───────────────────────────────────────────────────

type Covers = { sumInsuredCovers: Row[]; optionalCovers: CoverRow[] };

/** Row `i` now names another client (or the same one spelt properly): its details follow. */
export function renameMemberCovers(covers: Covers, names: string[], i: number, to: string): Covers {
  if (!names[i] || names[i] === to) return covers;
  const mine = (r: Row) => memberIndexOf(names, lineName(r)) === i;
  return {
    sumInsuredCovers: covers.sumInsuredCovers.map((r) => (mine(r) ? { ...r, memberName: to } : r)),
    optionalCovers: normalizeCovers(covers.optionalCovers).map((r) => {
      if (!mine(r)) return r;
      const { memberName: _old, ...rest } = r;
      return { ...rest, member: to };
    }),
  };
}

/** Row `i` is removed: its details go with it, unless another row has the same name. */
export function removeMemberCovers(covers: Covers, names: string[], i: number): Covers {
  if (names.some((n, j) => j !== i && plain(n) === plain(names[i]))) return covers;
  const keep = (r: Row) => memberIndexOf(names, lineName(r)) !== i;
  return {
    sumInsuredCovers: covers.sumInsuredCovers.filter(keep),
    optionalCovers: normalizeCovers(covers.optionalCovers).filter(keep),
  };
}
