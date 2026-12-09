/**
 * "Individual / Floater Policy" on health policies (2026-12-05, Ahpal Financial
 * Services): who is asked, how the choice is stored, the members' total, the
 * flag and the migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import {
  asksPolicyBasis, floaterValue, memberSumTotal, POLICY_BASIS_FLAG, policyBasis,
} from "@/lib/insurance/policy-basis";

describe("who is asked", () => {
  it("only the types with insured members details, for a firm with the flag", () => {
    for (const t of ["health", "critical_illness", "group_health"]) expect(asksPolicyBasis(true, t)).toBe(true);
    for (const t of ["motor", "travel", "personal_accident", "term", "fire"]) expect(asksPolicyBasis(true, t)).toBe(false);
    expect(asksPolicyBasis(false, "health")).toBe(false);
  });
});

describe("the choice", () => {
  it("is the familyFloater detail, both ways", () => {
    for (const b of ["individual", "floater", ""] as const) {
      expect(policyBasis({ familyFloater: floaterValue(b) })).toBe(b);
    }
    expect(policyBasis(null)).toBe("");
    expect(policyBasis({})).toBe("");
  });
});

describe("the members' total", () => {
  it("adds what is typed, commas and ₹ included", () => {
    expect(memberSumTotal([{ sumInsured: "5,00,000" }, { sumInsured: "₹ 300000" }, { name: "No figure" }])).toBe(800000);
    expect(memberSumTotal([{ sumInsured: { value: "250000" } }, { sumInsured: 100000 }])).toBe(350000);
  });

  it("is null when no member has a figure, so the figure on record stays", () => {
    expect(memberSumTotal([{ name: "A" }, { sumInsured: "" }, { sumInsured: "as per schedule" }])).toBeNull();
    expect(memberSumTotal([])).toBeNull();
    expect(memberSumTotal(undefined)).toBeNull();
  });
});

describe("the firm switch", () => {
  it("is a registered flag", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === POLICY_BASIS_FLAG)).toBe(true);
  });

  it("is switched on by migration for ARN-320014 alone", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0315_individual_floater_ahpal.sql"), "utf8");
    expect(sql).toContain("= '320014'");
    expect(sql).toContain(`"${POLICY_BASIS_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/insurance_policies/);
  });
});
