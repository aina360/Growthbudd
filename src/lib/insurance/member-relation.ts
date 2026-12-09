/**
 * How an insured member is related to the policyholder, from what the CRM
 * records — never guessed from a name, surname or age.
 *
 * In order: the family mapping (the policyholder is the head), the
 * policyholder's nominee list, the family mapping seen from a non-head, a
 * minor's guardian link, the member's own nominee list. Nothing found = "".
 *
 * Pure — the loader is member-relation-load.ts.
 */
import { roleLabel } from "@/lib/insurance/family-panel";
import { nameMatchKey } from "@/lib/rta/client-match";

export type RelationPerson = {
  id: string;
  name: string;
  gender: "M" | "F" | "O" | null;
  familyId: string | null;
  /** Relation to the family's head, as mapped. */
  familyRole: string | null;
  isHead: boolean;
  guardianInvestorId: string | null;
  /** "father" · "mother" · "court_appointed" */
  guardianRelation: string | null;
  nominees: { name?: string | null; relation?: string | null }[];
};

/** "Daughter_in law" → "daughter-in-law"; wife / husband read as spouse. */
function kind(role: string | null | undefined): string {
  const r = (role ?? "").trim().toLowerCase().replace(/[\s_-]+/g, "-");
  return r === "wife" || r === "husband" ? "spouse" : r;
}

const SAYS_NOTHING = new Set(["", "self", "head", "primary", "other"]);

const byGender = (g: RelationPerson["gender"], male: string, female: string, either: string) =>
  g === "M" ? male : g === "F" ? female : either;

/** X is Y's `relation`; what is Y to X? */
export function inverseRelation(relation: string | null | undefined, gender: RelationPerson["gender"]): string {
  switch (kind(relation)) {
    case "spouse":
      return "Spouse";
    case "son":
    case "daughter":
      return byGender(gender, "Father", "Mother", "Parent");
    case "father":
    case "mother":
      return byGender(gender, "Son", "Daughter", "Child");
    case "brother":
    case "sister":
    case "sibling":
      return byGender(gender, "Brother", "Sister", "Sibling");
    case "grandson":
    case "granddaughter":
      return byGender(gender, "Grandfather", "Grandmother", "Grandparent");
    case "grandfather":
    case "grandmother":
      return byGender(gender, "Grandson", "Granddaughter", "Grandchild");
    case "son-in-law":
    case "daughter-in-law":
      return byGender(gender, "Father-in-law", "Mother-in-law", "");
    default:
      return "";
  }
}

/** Two members who are neither of them the head: only what the mapping settles. */
function viaHead(member: RelationPerson, holder: RelationPerson): string {
  const m = kind(member.familyRole);
  const h = kind(holder.familyRole);
  const child = (r: string) => r === "son" || r === "daughter";
  const parent = (r: string) => r === "father" || r === "mother";
  if (h === "spouse" && child(m)) return roleLabel(m);
  if (child(h) && m === "spouse") return byGender(member.gender, "Father", "Mother", "Parent");
  if (child(h) && child(m)) return byGender(member.gender, "Brother", "Sister", "Sibling");
  if (parent(h) && parent(m)) return "Spouse";
  return "";
}

function nomineeNamed(list: RelationPerson["nominees"], name: string): string {
  const key = nameMatchKey(name);
  if (!key) return "";
  const hit = list.find((n) => nameMatchKey(n.name) === key && !SAYS_NOTHING.has(kind(n.relation)));
  return hit ? roleLabel(hit.relation) : "";
}

export function relationOfMember(member: RelationPerson, holder: RelationPerson): string {
  if (member.id === holder.id) return "Self";
  const sameFamily = !!member.familyId && member.familyId === holder.familyId;

  if (sameFamily && holder.isHead && !SAYS_NOTHING.has(kind(member.familyRole))) return roleLabel(member.familyRole);

  const named = nomineeNamed(holder.nominees, member.name);
  if (named) return named;

  if (sameFamily && member.isHead) {
    const r = inverseRelation(holder.familyRole, member.gender);
    if (r) return r;
  } else if (sameFamily && !holder.isHead) {
    const r = viaHead(member, holder);
    if (r) return r;
  }

  const parentLink = (r: string | null) => r === "father" || r === "mother";
  if (member.guardianInvestorId === holder.id && parentLink(member.guardianRelation)) {
    return byGender(member.gender, "Son", "Daughter", "Child");
  }
  if (holder.guardianInvestorId === member.id && parentLink(holder.guardianRelation)) {
    return roleLabel(holder.guardianRelation);
  }

  return inverseRelation(nomineeNamed(member.nominees, holder.name), member.gender);
}
