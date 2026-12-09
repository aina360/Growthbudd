import { describe, expect, it } from "vitest";
import { familyMatches, filterGroups, memberMatches, mobileDigits } from "@/lib/investors/duplicate-search";

const nimesh = { name: "Mr. Nimesh C Shah", pan: "ABCDE1234F", phone: "+91 98765 43210", email: "Nimesh.Shah@Example.com" };
const minor = { name: "DD", pan: "MINOR:ACDFR2343R:DD", phone: null, email: null };

describe("Find Duplicates search", () => {
  it("finds a name in any word order", () => {
    expect(memberMatches(nimesh, "nimesh shah")).toBe(true);
    expect(memberMatches(nimesh, "Shah Nimesh")).toBe(true);
    expect(memberMatches(nimesh, "shah c nimesh")).toBe(true);
    expect(memberMatches(nimesh, "nim")).toBe(true);
    expect(memberMatches(nimesh, "nimesh patel")).toBe(false);
  });

  it("finds a PAN, whole or part, and a guardian PAN inside a minor's key", () => {
    expect(memberMatches(nimesh, "abcde1234f")).toBe(true);
    expect(memberMatches(nimesh, "ABCDE")).toBe(true);
    expect(memberMatches(minor, "ACDFR2343R")).toBe(true);
    expect(memberMatches(minor, "acdfr")).toBe(true);
    expect(memberMatches(minor, "ZZZZZ9999Z")).toBe(false);
    expect(memberMatches(nimesh, "AB")).toBe(false); // too short to be a PAN
  });

  it("finds a mobile with or without the country code", () => {
    for (const q of ["9876543210", "+919876543210", "+91 98765 43210", "919876543210", "09876543210", "98765-43210", "43210"]) {
      expect(memberMatches(nimesh, q), q).toBe(true);
    }
    expect(memberMatches(nimesh, "9999999999")).toBe(false);
    expect(memberMatches(minor, "9876543210")).toBe(false);
  });

  it("reads a typed mobile number", () => {
    expect(mobileDigits("+91 98765 43210")).toBe("9876543210");
    expect(mobileDigits("0 98765 43210")).toBe("9876543210");
    expect(mobileDigits("123")).toBeNull();
    expect(mobileDigits("nimesh")).toBeNull();
  });

  it("finds an email, whole or part", () => {
    expect(memberMatches(nimesh, "nimesh.shah@example.com")).toBe(true);
    expect(memberMatches(nimesh, "@example.com")).toBe(true);
    expect(memberMatches(nimesh, "other@example.com")).toBe(false);
  });

  it("keeps the whole group when one record matches, and everything when nothing is typed", () => {
    const groups = [{ id: 1, members: [nimesh, minor] }, { id: 2, members: [{ name: "Zed", pan: null, phone: null, email: null }] }];
    expect(filterGroups(groups, "acdfr2343r").map((g) => g.id)).toEqual([1]);
    expect(filterGroups(groups, "  ")).toHaveLength(2);
    expect(filterGroups(groups, "nobody here")).toHaveLength(0);
  });

  it("finds a family grouping by name, any order", () => {
    expect(familyMatches("Shah Nimesh Family", "family shah")).toBe(true);
    expect(familyMatches("Shah Nimesh Family", "patel")).toBe(false);
    expect(familyMatches(null, "")).toBe(true);
  });
});
