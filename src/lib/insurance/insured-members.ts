/**
 * "Insured member details" filled from the Client list — one firm's way (Ahpal,
 * 2026-12-05), behind the per-firm flag `insuranceMembersFromClients`.
 *
 * A member is looked up in the client master, or added there first; the row
 * carries `investorId` and takes the client's gender and date of birth. The
 * Insured address and Nominee columns are not asked (a health policy's nominee
 * is for the whole policy). Rows live in `details.insuredMembers` as before.
 *
 * Plain module — imported by "use client" forms and tests.
 */
import { ageFromDob } from "@/lib/insurance/family-panel";
import { cellText } from "@/lib/insurance/extra-fields";
import { hasMemberDetails } from "@/lib/insurance/policy-basis";
import { defaultTaxStatus } from "@/lib/investors/client-types";

export const MEMBERS_FROM_CLIENTS_FLAG = "insuranceMembersFromClients";

export const usesClientMembers = (flagOn: boolean, policyType: string): boolean => flagOn && hasMemberDetails(policyType);

/**
 * Life policies, same switch (2026-12-11): the "Life assured" table also takes its
 * people from the Client list — name looked up (or the client added first), gender,
 * date of birth and relation from the client master, age worked out from the date
 * of birth. `kind` is the form's kind ("life" for every Life policy type).
 */
export const usesClientLifeAssured = (flagOn: boolean, kind: string): boolean => flagOn && kind === "life";

export type MemberRow = Record<string, unknown>;

/** What a row takes from the client it names. */
export type ClientMember = { investorId: string; name: string; gender: string; dob: string; age: string };

const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };

export function memberFromClient(c: { id: string; name?: unknown; gender?: unknown; dob?: unknown }): ClientMember {
  const dob = c.dob ? String(c.dob).slice(0, 10) : "";
  return { investorId: c.id, name: String(c.name ?? ""), gender: GENDER[String(c.gender ?? "")] ?? "", dob, age: ageFromDob(dob) };
}

export const memberName = (r: MemberRow | undefined): string => cellText(r?.name).trim();
const key = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/** Put a chosen client on row `index`; with none, on the first blank row, else a new one. */
export function placeMember(rows: MemberRow[], index: number | null, member: ClientMember): MemberRow[] {
  const at = index ?? rows.findIndex((r) => !Object.values(r).some((v) => cellText(v).trim() !== ""));
  if (at < 0 || at >= rows.length) return [...rows, { ...member }];
  return rows.map((r, i) => (i === at ? { ...r, ...member } : r));
}

/** A document read again keeps the client each already-chosen name stands for. */
export function keepLinks(before: unknown, after: MemberRow[]): MemberRow[] {
  const linked = new Map<string, unknown>();
  for (const r of Array.isArray(before) ? (before as MemberRow[]) : []) {
    if (r?.investorId && memberName(r)) linked.set(key(memberName(r)), r.investorId);
  }
  return after.map((r) => (linked.has(key(memberName(r))) ? { ...r, investorId: linked.get(key(memberName(r))) } : r));
}

/** Names a saved policy already held without a client — editing it is not blocked by them. */
export const unlinkedNames = (rows: unknown): Set<string> =>
  new Set((Array.isArray(rows) ? (rows as MemberRow[]) : []).filter((r) => !r?.investorId && memberName(r)).map((r) => key(memberName(r))));

/** Rows still to be chosen from the Client list before the policy can be saved. */
export function rowsToLink(rows: MemberRow[], alreadySaved: Set<string>): number[] {
  return rows.flatMap((r, i) => (!r?.investorId && memberName(r) && !alreadySaved.has(key(memberName(r))) ? [i] : []));
}

/**
 * Put the looked-up relations on the rows. Only a blank box, a value the form
 * filled itself (`filled`: investorId → relation), or "Self" left on someone who
 * is no longer the policyholder is written; what a person typed stays.
 */
export function fillRelations(
  rows: MemberRow[],
  relations: Record<string, string>,
  holderId: string,
  filled: Record<string, string>,
): MemberRow[] {
  let changed = false;
  const next = rows.map((r) => {
    const id = r?.investorId ? String(r.investorId) : "";
    if (!id) return r;
    const cur = cellText(r.relation).trim();
    const replaceable = cur === "" || cur === filled[id] || (cur === "Self" && id !== holderId);
    const relation = relations[id] ?? "";
    if (!replaceable || cur === relation) return r;
    changed = true;
    return { ...r, relation };
  });
  return changed ? next : rows;
}

export type NewMember = {
  name: string; dob: string; gender: string; pan: string;
  guardianName: string; guardianPan: string; phone: string; email: string;
};

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** Under 18 on the date of birth given: added as a minor, under a guardian. */
export const isUnderAge = (dob: string): boolean => {
  const age = ageFromDob(dob);
  return age !== "" && Number(age) < 18;
};

/** The POST /api/investors body for a member who is not a client yet, or what is missing. */
export function newClientBody(m: NewMember): { error: string } | { body: Record<string, unknown> } {
  const name = m.name.trim();
  const pan = m.pan.trim().toUpperCase();
  const guardianPan = m.guardianPan.trim().toUpperCase();
  if (name.length < 2) return { error: "Enter the member's name." };
  if (!m.dob || ageFromDob(m.dob) === "") return { error: "Enter the date of birth." };
  if (!GENDER[m.gender]) return { error: "Choose the gender." };
  const minor = isUnderAge(m.dob);
  if (pan && !PAN_RE.test(pan)) return { error: "PAN should look like ABCDE1234F." };
  if (minor && guardianPan && !PAN_RE.test(guardianPan)) return { error: "Guardian PAN should look like ABCDE1234F." };
  if (!minor && !pan) return { error: "PAN is required to add a client." };
  if (minor && !pan && !guardianPan) return { error: "A minor needs their own PAN or the guardian's PAN." };
  const category = minor ? "minor" : "individual";
  return {
    body: {
      name,
      pan,
      dob: m.dob,
      gender: m.gender,
      investorCategory: category,
      taxStatus: defaultTaxStatus(category) || undefined,
      phone: m.phone.trim() || undefined,
      email: m.email.trim() || undefined,
      ...(minor ? { typeDetails: { guardian: { name: m.guardianName.trim(), pan: guardianPan } } } : {}),
    },
  };
}
