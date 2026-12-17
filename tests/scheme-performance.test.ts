import { describe, expect, it } from "vitest";
import {
  fillMissingPerformance,
  performanceFrom,
  performanceStale,
  performanceText,
  strip,
  trailingReturns,
  type NavPoint,
} from "@/lib/mf/scheme-performance-core";

const DAY = 86_400_000;
const END = Date.UTC(2026, 11, 16);

/** Daily NAVs growing at `rate` a year for `years`, ending on END. */
function series(years: number, rate: number, start = 10): NavPoint[] {
  const days = Math.round(years * 365);
  const out: NavPoint[] = [];
  for (let d = days; d >= 0; d--) {
    const t = END - d * DAY;
    const elapsed = (days - d) / 365;
    out.push({ t, nav: start * Math.pow(1 + rate, elapsed) });
  }
  return out;
}

describe("trailingReturns", () => {
  it("annualises a steady 12% a year over every period it has", () => {
    const r = trailingReturns(series(12, 0.12));
    for (const k of ["y1", "y3", "y5", "y10"] as const) expect(r[k]!).toBeCloseTo(12, 1);
    expect(r.si!).toBeCloseTo(12, 1);
  });

  it("gives no figure for a period older than the scheme", () => {
    const r = trailingReturns(series(4, 0.1));
    expect(r.y3!).toBeCloseTo(10, 1);
    expect(r.y5).toBeNull();
    expect(r.y10).toBeNull();
  });

  it("uses the last NAV before a holiday", () => {
    const pts = series(2, 0.1).filter((p) => p.t !== END - 365 * DAY); // no NAV exactly a year ago
    expect(trailingReturns(pts).y1!).toBeCloseTo(10, 0);
  });
});

describe("performanceFrom", () => {
  it("rounds to two places and dates the snapshot", () => {
    const p = performanceFrom("119551", "HDFC Flexi Cap Fund - Regular Plan - Growth", series(6, 0.15))!;
    expect(p.asOf).toBe("2026-12-16");
    expect(p.y5).toBeCloseTo(15, 1);
    expect(p.y10).toBeNull();
    expect(p.withheld).toBeUndefined();
  });

  it("withholds every figure for a scheme under a year old", () => {
    const p = performanceFrom("1", "New Fund - Regular - Growth", series(0.8, 0.2))!;
    expect(p.withheld).toBe("young");
    expect([p.y1, p.y3, p.y5, p.y10]).toEqual([null, null, null, null]);
  });

  it("withholds every figure for an IDCW option", () => {
    const p = performanceFrom("2", "Some Fund - Regular Plan - IDCW Payout", series(5, 0.1))!;
    expect(p.withheld).toBe("idcw");
    expect(p.y1).toBeNull();
  });
});

describe("performanceText", () => {
  it("lists only the periods with a figure", () => {
    expect(performanceText({ schemeCode: "1", asOf: "2026-12-16", nav: 10, y1: 12.44, y3: -3.2, y5: null, y10: null }))
      .toBe("1Y 12.4% · 3Y −3.2%");
  });
  it("says why when withheld, and nothing when absent", () => {
    expect(performanceText({ schemeCode: "1", asOf: "2026-12-16", nav: 10, y1: null, y3: null, y5: null, y10: null, withheld: "idcw" }))
      .toMatch(/IDCW/);
    expect(performanceText(undefined)).toBeNull();
  });
});

describe("a proposal line's figures", () => {
  const perf = { schemeCode: "119551", asOf: "2026-12-10", nav: 10, y1: 12, y3: 14, y5: 15, y10: null };

  it("never keeps a figure the browser sent", () => {
    const line = strip({ kind: "mf", schemeName: "X", schemeCode: "119551", performance: { ...perf, y1: 99 } });
    expect("performance" in line).toBe(false);
  });

  it("falls back to the stored figure for the same scheme only", () => {
    const [same, other] = fillMissingPerformance(
      [{ kind: "mf", schemeName: "X", schemeCode: "119551" }, { kind: "mf", schemeName: "Y", schemeCode: "999" }],
      [{ kind: "mf", schemeName: "X", schemeCode: "119551", performance: perf }],
    );
    expect((same as any).performance).toEqual(perf);
    expect((other as any).performance).toBeUndefined();
  });

  it("is stale when missing, for another scheme, or over a week old", () => {
    const now = Date.UTC(2026, 11, 16);
    expect(performanceStale([{ kind: "mf", schemeCode: "119551", performance: perf }], 7, now)).toBe(false);
    expect(performanceStale([{ kind: "mf", schemeCode: "119551" }], 7, now)).toBe(true);
    expect(performanceStale([{ kind: "mf", schemeCode: "5", performance: perf }], 7, now)).toBe(true);
    expect(performanceStale([{ kind: "mf", schemeCode: "119551", performance: { ...perf, asOf: "2026-11-30" } }], 7, now)).toBe(true);
    expect(performanceStale([{ kind: "insurance" }], 7, now)).toBe(false);
  });
});
