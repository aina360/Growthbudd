/**
 * The general risk-profile link (/rp/<token>): what a client types is read the
 * way the CRM stores it, and wrong guesses run out.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  cleanIdNumber,
  cleanMobile,
  MISS_LIMITS,
  missBudgetSpent,
  newRiskFormToken,
  recordMiss,
  resetMissesForTest,
} from "@/lib/risk-profile/general-link";

describe("what the client types", () => {
  it("reads a mobile typed with or without the country code", () => {
    expect(cleanMobile("98765 43210")).toBe("9876543210");
    expect(cleanMobile("+91 98765-43210")).toBe("9876543210");
    expect(cleanMobile("09876543210")).toBe("9876543210");
    expect(cleanMobile("98765")).toBeNull();
    expect(cleanMobile(undefined)).toBeNull();
  });

  it("reads a PAN in any case, with stray spaces", () => {
    expect(cleanIdNumber(" abcde 1234f ")).toBe("ABCDE1234F");
    expect(cleanIdNumber("AB")).toBeNull();
    expect(cleanIdNumber("ABCDE-1234F")).toBeNull();
    expect(cleanIdNumber(12345)).toBeNull();
  });

  it("makes a long, URL-safe, different token each time", () => {
    const a = newRiskFormToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(newRiskFormToken()).not.toBe(a);
  });
});

describe("wrong guesses", () => {
  beforeEach(() => resetMissesForTest());

  it("blocks a PAN once its guesses are spent, whoever asks", () => {
    for (let i = 0; i < MISS_LIMITS.perPan; i++) {
      expect(missBudgetSpent("ABCDE1234F", `10.0.0.${i}`)).toBe(false);
      recordMiss("ABCDE1234F", `10.0.0.${i}`);
    }
    expect(missBudgetSpent("ABCDE1234F", "10.9.9.9")).toBe(true);
    expect(missBudgetSpent("ZZZZZ9999Z", "10.9.9.9")).toBe(false);
  });

  it("blocks an address that keeps guessing different PANs", () => {
    for (let i = 0; i < MISS_LIMITS.perAddress; i++) recordMiss(`AAAAA${1000 + i}A`, "10.1.1.1");
    expect(missBudgetSpent("QQQQQ1111Q", "10.1.1.1")).toBe(true);
    expect(missBudgetSpent("QQQQQ1111Q", "10.2.2.2")).toBe(false);
  });

  it("lets the budget refill after the hour", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < MISS_LIMITS.perPan; i++) recordMiss("ABCDE1234F", "10.0.0.1", t0);
    expect(missBudgetSpent("ABCDE1234F", "10.0.0.1", t0 + 1000)).toBe(true);
    expect(missBudgetSpent("ABCDE1234F", "10.0.0.1", t0 + MISS_LIMITS.windowMs + 1)).toBe(false);
  });
});
