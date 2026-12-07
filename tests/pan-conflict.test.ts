/**
 * A minor with no PAN is stored under an import key built from the guardian's
 * PAN, and merging compared it as a PAN: one child under the mother's and the
 * father's PAN, or the minor record beside the major one, read as two people.
 */
import { describe, expect, it } from "vitest";
import { hasMinorKey, panConflict, type PanIdentity } from "@/lib/investors/pan-conflict";

const MOTHER = "AAAPM1111M";
const FATHER = "BBBPF2222F";
const OWN = "CCCPC3333C";

const child = (pan: string | null, over: Partial<PanIdentity> = {}): PanIdentity => ({
  pan, name: "Aarav Raj Shah", dob: "2009-05-14", ...over,
});

describe("panConflict", () => {
  const underMother = child(`MINOR:${MOTHER}:AARAVRAJSHAH`);
  const underFather = child(`MINOR:${FATHER}:AARAVRAJSHAH`, { name: "SHAH AARAV RAJ" });

  it("reads one child under either guardian as one person", () => {
    expect(panConflict(underMother, underFather)).toBe(false);
  });

  it("reads the minor record and the one made on turning major as one person", () => {
    expect(panConflict(child(OWN), underMother)).toBe(false);
    expect(panConflict(underFather, child(OWN))).toBe(false);
    expect(panConflict(child(OWN), child(`MINOR:${OWN}`))).toBe(false);
  });

  it("keeps the warning for a sibling under the same guardian", () => {
    expect(panConflict(underMother, child(`MINOR:${MOTHER}:DIYARAJSHAH`, { name: "Diya Raj Shah" }))).toBe(true);
  });

  it("keeps the warning without the same date of birth", () => {
    expect(panConflict(underMother, { ...underFather, dob: "2011-01-02" })).toBe(true);
    expect(panConflict(underMother, { ...underFather, dob: null })).toBe(true);
    expect(panConflict({ ...underMother, dob: null }, { ...underFather, dob: null })).toBe(true);
  });

  it("keeps the warning when one word is all the name there is", () => {
    expect(panConflict({ ...underMother, name: "Aarav" }, { ...underFather, name: "Aarav" })).toBe(true);
  });

  it("never reads two real PANs as one person, whatever the name says", () => {
    expect(panConflict(child(OWN), child(MOTHER))).toBe(true);
    expect(panConflict(child(OWN), child(`MINOR:${MOTHER}`))).toBe(true);
  });

  it("keeps the warning when the other record's PAN is the guardian's", () => {
    expect(panConflict(child(MOTHER), underMother)).toBe(true);
  });

  it("has nothing to say when a record has no PAN at all", () => {
    expect(panConflict(child(null), underMother)).toBe(false);
    expect(panConflict(child(OWN), child(OWN.toLowerCase()))).toBe(false);
  });

  it("knows an import key from a PAN", () => {
    expect(hasMinorKey(OWN, underMother.pan)).toBe(true);
    expect(hasMinorKey(OWN, MOTHER, null)).toBe(false);
  });
});
