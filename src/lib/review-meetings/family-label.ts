import type { FamilyMemberLite } from "@/lib/families/lookup";
import { roleLabel } from "@/lib/families/roles";

/** A member in the "who attended" dropdown: "Name (Head)", "Name (Spouse)". Pure: pages and the form share it. */
export const familyMemberLabel = (m: Pick<FamilyMemberLite, "name" | "isHead" | "familyRole">) =>
  m.isHead ? `${m.name} (Head)` : m.familyRole ? `${m.name} (${roleLabel(m.familyRole)})` : m.name;
