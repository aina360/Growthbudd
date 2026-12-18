import { describe, expect, it } from "vitest";
import { categoryLadder, ladderProblem, pickCategory, readCategoryRule } from "@/lib/investors/category-rules";

const rows = ["A", "B", "C", "D"].map((k, i) => ({ key: k, label: `Category ${k}`, isActive: true, sortOrder: i + 1 }));
const bands = {
  A: { minAum: 5_00_00_000, minSip: 5_00_000 },
  B: { minAum: 1_00_00_000, minSip: 1_00_000 },
  C: { minAum: 25_00_000, minSip: 25_000 },
};

describe("automatic client categories", () => {
  it("either basis: the first category reached on AUM or SIP wins, the last takes everyone else", () => {
    const l = categoryLadder(readCategoryRule({ enabled: true, basis: "either", bands }), rows);
    expect(pickCategory(l, 6_00_00_000, 0)).toBe("A");
    expect(pickCategory(l, 10_00_000, 1_50_000)).toBe("B"); // SIP lifts a small AUM
    expect(pickCategory(l, 30_00_000, 0)).toBe("C");
    expect(pickCategory(l, 0, 0)).toBe("D");
  });

  it("AUM basis ignores the SIP book, SIP basis ignores AUM", () => {
    const aum = categoryLadder(readCategoryRule({ enabled: true, basis: "aum", bands }), rows);
    expect(pickCategory(aum, 10_00_000, 9_00_000)).toBe("D");
    const sip = categoryLadder(readCategoryRule({ enabled: true, basis: "sip", bands }), rows);
    expect(pickCategory(sip, 9_00_00_000, 0)).toBe("D");
    expect(pickCategory(sip, 0, 30_000)).toBe("C");
  });

  it("skips switched-off categories and a category with no starting figure", () => {
    const r = rows.map((x) => (x.key === "B" ? { ...x, isActive: false } : x));
    const l = categoryLadder(readCategoryRule({ enabled: true, basis: "aum", bands: { A: bands.A } }), r);
    expect(l.map((s) => s.code)).toEqual(["A", "C", "D"]);
    expect(pickCategory(l, 2_00_00_000, 0)).toBe("D");
  });

  it("refuses a lower category that starts higher than the one above it", () => {
    const l = categoryLadder(readCategoryRule({ enabled: true, basis: "aum", bands: { ...bands, C: { minAum: 2_00_00_000, minSip: null } } }), rows);
    expect(ladderProblem(l, "aum")).toMatch(/Category B must start at a higher AUM than Category C/);
    expect(ladderProblem(categoryLadder(readCategoryRule({ enabled: true, basis: "either", bands }), rows), "either")).toBeNull();
  });

  it("reads a missing or malformed rule as switched off", () => {
    expect(readCategoryRule(undefined)).toEqual({ enabled: false, basis: "either", bands: {} });
    expect(readCategoryRule({ enabled: "yes", basis: "x", bands: { "a!": {} } }).enabled).toBe(false);
  });
});
