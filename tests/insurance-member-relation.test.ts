/**
 * The Relation box of an insured member (2026-12-05, Ahpal Financial Services):
 * what the family mapping and the client master settle, and what stays blank.
 */
import { describe, expect, it } from "vitest";
import { fillRelations } from "@/lib/insurance/insured-members";
import { relationOfMember, type RelationPerson } from "@/lib/insurance/member-relation";

const person = (id: string, over: Partial<RelationPerson> = {}): RelationPerson => ({
  id, name: `${id} Shah`, gender: null, familyId: null, familyRole: null, isHead: false,
  guardianInvestorId: null, guardianRelation: null, nominees: [], ...over,
});
const inFamily = (id: string, familyRole: string, over: Partial<RelationPerson> = {}) =>
  person(id, { familyId: "f1", familyRole, ...over });
const head = inFamily("Atul", "self", { isHead: true, gender: "M" });
const wife = inFamily("Ishita", "spouse", { gender: "F" });
const son = inFamily("Ravi", "son", { gender: "M" });

describe("from the family mapping", () => {
  it("is the mapped relation when the policyholder is the head", () => {
    expect(relationOfMember(wife, head)).toBe("Spouse");
    expect(relationOfMember(inFamily("Asha", "daughter_in_law"), head)).toBe("Daughter in law");
    expect(relationOfMember(head, head)).toBe("Self");
  });

  it("is turned round for the head, and worked out between two members", () => {
    expect(relationOfMember(head, wife)).toBe("Spouse");
    expect(relationOfMember(head, son)).toBe("Father");
    expect(relationOfMember(son, wife)).toBe("Son");
    expect(relationOfMember(wife, son)).toBe("Mother");
    expect(relationOfMember(inFamily("Riya", "daughter", { gender: "F" }), son)).toBe("Sister");
  });

  it("stays blank when the mapping does not settle it", () => {
    expect(relationOfMember(inFamily("X", "other"), head)).toBe("");
    expect(relationOfMember(inFamily("X", "sibling"), son)).toBe("");
    expect(relationOfMember(person("Ishita"), person("Atul"))).toBe("");
  });
});

describe("from the client master", () => {
  it("reads the policyholder's nominee list, whatever the word order", () => {
    const holder = person("Atul", { nominees: [{ name: "Shah Ishita", relation: "Spouse" }] });
    expect(relationOfMember(person("Ishita"), holder)).toBe("Spouse");
  });

  it("turns round the member's own nominee entry", () => {
    const member = person("Ravi", { gender: "M", nominees: [{ name: "Atul Shah", relation: "Father" }] });
    expect(relationOfMember(member, person("Atul"))).toBe("Son");
  });

  it("follows a minor's guardian link, either way", () => {
    const kid = person("Riya", { gender: "F", guardianInvestorId: "Atul", guardianRelation: "father" });
    expect(relationOfMember(kid, person("Atul"))).toBe("Daughter");
    expect(relationOfMember(person("Atul"), kid)).toBe("Father");
    expect(relationOfMember({ ...kid, guardianRelation: "court_appointed" }, person("Atul"))).toBe("");
  });
});

describe("writing it on the rows", () => {
  const rows = [
    { investorId: "a", relation: "Self" },
    { investorId: "b", relation: "" },
    { investorId: "c", relation: "Cousin" },
    { name: "typed only" },
  ];

  it("fills blanks and leaves what was typed", () => {
    const out = fillRelations(rows, { a: "Self", b: "Spouse", c: "Son" }, "a", {});
    expect(out.map((r) => r.relation)).toEqual(["Self", "Spouse", "Cousin", undefined]);
  });

  it("follows a change of policyholder for what the form filled", () => {
    const out = fillRelations([{ investorId: "a", relation: "Self" }, { investorId: "b", relation: "Spouse" }], { a: "Spouse", b: "Self" }, "b", { b: "Spouse" });
    expect(out.map((r) => r.relation)).toEqual(["Spouse", "Self"]);
  });

  it("returns the same list when nothing changes", () => {
    expect(fillRelations(rows, { a: "Self" }, "a", {})).toBe(rows);
  });
});
