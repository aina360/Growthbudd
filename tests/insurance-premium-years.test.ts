/**
 * "No of Years Premium Paid" on General policies (2026-12-04, Ahpal Financial
 * Services): the date rules, the flag and the migration that switches it on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import {
  followTerm, NO_TERM_DATES, PREMIUM_YEARS_FLAG, termDates, usesPremiumYears,
} from "@/lib/insurance/premium-years";

const input = (startISO: string, years: string, premiumYears = true) => ({ startISO, years, premiumYears });

describe("the dates", () => {
  it("next due is a day short of N years, expiry is N years", () => {
    expect(termDates("2026-12-02", "1", true)).toEqual({ nextPremiumDueDate: "2027-12-01", maturityDate: "2027-12-02" });
    expect(termDates("2026-12-02", 3, true)).toEqual({ nextPremiumDueDate: "2029-12-01", maturityDate: "2029-12-02" });
    expect(termDates("2027-01-01", 1, true)).toEqual({ nextPremiumDueDate: "2027-12-31", maturityDate: "2028-01-01" });
    expect(termDates("2028-02-29", 1, true)).toEqual({ nextPremiumDueDate: "2029-02-28", maturityDate: "2029-03-01" });
  });

  it("keeps the ordinary rule without the flag", () => {
    expect(termDates("2026-12-02", "1", false)).toEqual({ maturityDate: "2027-12-01", nextPremiumDueDate: "" });
  });

  it("fills nothing without a start or a positive number of years", () => {
    for (const [s, y] of [["", "1"], ["2026-12-02", ""], ["2026-12-02", "0"]]) {
      expect(termDates(s, y, true)).toEqual(NO_TERM_DATES);
    }
  });

  it("applies to General types only, for a firm with the flag", () => {
    expect(usesPremiumYears(true, "health")).toBe(true);
    expect(usesPremiumYears(true, "motor")).toBe(true);
    expect(usesPremiumYears(true, "term")).toBe(false);
    expect(usesPremiumYears(true, "endowment")).toBe(false);
    expect(usesPremiumYears(false, "health")).toBe(false);
  });
});

describe("following start and years", () => {
  it("fills blank dates and follows a change of years", () => {
    const a = followTerm(NO_TERM_DATES, NO_TERM_DATES, input("2026-12-02", "1"));
    expect(a.dates).toEqual({ maturityDate: "2027-12-02", nextPremiumDueDate: "2027-12-01" });
    const b = followTerm(a.dates, a.auto, input("2026-12-02", "2"));
    expect(b.dates).toEqual({ maturityDate: "2028-12-02", nextPremiumDueDate: "2028-12-01" });
  });

  it("leaves a typed or read-off date alone", () => {
    const typed = { maturityDate: "2027-11-30", nextPremiumDueDate: "2027-06-01" };
    expect(followTerm(typed, NO_TERM_DATES, input("2026-12-02", "1")).dates).toEqual(typed);
  });

  it("moving to a Life policy drops the filled next due and uses the ordinary expiry", () => {
    const a = followTerm(NO_TERM_DATES, NO_TERM_DATES, input("2026-12-02", "1"));
    expect(followTerm(a.dates, a.auto, input("2026-12-02", "1", false)).dates)
      .toEqual({ maturityDate: "2027-12-01", nextPremiumDueDate: "" });
  });

  it("never touches the next due without the flag", () => {
    const typed = { maturityDate: "", nextPremiumDueDate: "2027-06-01" };
    expect(followTerm(typed, NO_TERM_DATES, input("2026-12-02", "1", false)).dates)
      .toEqual({ maturityDate: "2027-12-01", nextPremiumDueDate: "2027-06-01" });
  });
});

describe("the firm switch", () => {
  it("is a registered flag", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === PREMIUM_YEARS_FLAG)).toBe(true);
  });

  it("is switched on by migration for ARN-320014 alone", () => {
    const sql = readFileSync(join(__dirname, "..", "drizzle", "migrations", "0314_premium_years_paid_ahpal.sql"), "utf8");
    expect(sql).toContain("= '320014'");
    expect(sql).toContain(`"${PREMIUM_YEARS_FLAG}": true`);
    expect(sql).toContain("app.is_platform_admin");
    expect(sql).not.toMatch(/insurance_policies/);
  });
});
