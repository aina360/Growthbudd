/** Group Code: which family a stored value names, and saving one custom field alone. */
import { describe, expect, it } from "vitest";
import { familyByGroupCode } from "@/lib/families/group-code";
import { patchCustomFields } from "@/lib/custom-fields/values";

const answer = (rows: Array<{ id: string; by_code: boolean }>) => ({ execute: async () => ({ rows }) }) as never;

describe("familyByGroupCode", () => {
  it("takes the family with that code over one that only shares the name", async () => {
    expect(await familyByGroupCode(answer([{ id: "a", by_code: true }, { id: "b", by_code: false }]), "t", "FAM-0001")).toBe("a");
  });
  it("takes a name only when one family has it", async () => {
    expect(await familyByGroupCode(answer([{ id: "b", by_code: false }]), "t", "Shah Family")).toBe("b");
    expect(await familyByGroupCode(answer([{ id: "b", by_code: false }, { id: "c", by_code: false }]), "t", "Shah Family")).toBeNull();
  });
  it("names nothing for a blank or unknown value", async () => {
    expect(await familyByGroupCode(answer([]), "t", "old code 12")).toBeNull();
    expect(await familyByGroupCode(answer([{ id: "a", by_code: true }]), "t", "  ")).toBeNull();
  });
});

describe("patchCustomFields", () => {
  it("changes only the keys named, clearing one sent blank", () => {
    const before = { group_code: "FAM-0001", alternate_mobile: "98" };
    expect(patchCustomFields(before, { group_code: "FAM-0002" }, ["group_code"])).toEqual({ group_code: "FAM-0002", alternate_mobile: "98" });
    expect(patchCustomFields(before, {}, ["group_code"])).toEqual({ alternate_mobile: "98" });
  });
});
