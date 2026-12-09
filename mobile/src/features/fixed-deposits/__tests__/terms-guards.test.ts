import { daysBetween, maturityDateFor, tenureBetween, tenureLabel, computeMaturity, isLive } from "../terms";

describe("FD terms on messy dates", () => {
  test("a timestamped date reads as its day", () => {
    expect(daysBetween("2026-01-01T00:00:00.000Z", "2026-01-31")).toBe(30);
    expect(tenureBetween("2025-01-15T00:00:00Z", "2026-01-15 00:00:00+00")).toEqual({ months: 12, days: 0 });
  });

  test("a blank or unreadable date never throws", () => {
    expect(Number.isNaN(daysBetween("", "2026-01-01"))).toBe(true);
    expect(tenureBetween("null", "2026-01-01")).toEqual({ months: 0, days: 0 });
    expect(tenureBetween(undefined as any, undefined as any)).toEqual({ months: 0, days: 0 });
    expect(maturityDateFor("", 12, 0)).toBe("");
    expect(computeMaturity({ principal: 100000, rate: 7, depositDate: "null", maturityDate: "null", payout: "cumulative", compounding: "quarterly" })).toBeNull();
  });

  test("the maths is unchanged on clean dates", () => {
    expect(maturityDateFor("2026-01-31", 1, 0)).toBe("2026-02-28");
    expect(tenureBetween("2026-04-15", "2027-04-25")).toEqual({ months: 12, days: 10 });
  });

  test("tenureLabel reads numerics sent as strings", () => {
    expect(tenureLabel("13" as any, "5" as any)).toBe("1 yr 1 mo 5 days");
    expect(tenureLabel(null, null)).toBe("—");
    expect(tenureLabel("abc" as any, undefined)).toBe("—");
  });

  test("isLive tolerates a missing status", () => {
    expect(isLive(null)).toBe(false);
    expect(isLive("active")).toBe(true);
  });
});
