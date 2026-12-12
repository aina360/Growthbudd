/**
 * Goal Gap calculator (src/lib/calculators/goal-gap.ts). The worked example is
 * the review-meeting case: ₹10 lakh portfolio, ₹5,000/month SIP, ₹1 crore in
 * 15 years, 12% assumed return, a 10% step-up to test. Figures were checked by
 * hand (₹10L × 1.12^15 = ₹54,73,566; gap ₹45,26,434; 475.9 × ₹9,511 = the gap)
 * and the plans are also checked against sip360's own FV functions, so a change
 * of convention fails here.
 */

import { describe, expect, it } from "vitest";
import { formatDuration, goalGap, monthsToTarget, stepUpPctNeeded } from "@/lib/calculators/goal-gap";
import { fvLumpsum, fvSip, fvStepUpSip } from "@/lib/calculators/sip360";

const BASE = { portfolio: 1_000_000, currentSip: 5_000, target: 10_000_000, years: 15, ratePct: 12, stepUpPct: 10 };

describe("Goal Gap — the worked example", () => {
  const r = goalGap(BASE);

  it("grows the portfolio and finds the gap the SIP must fill", () => {
    expect(Math.round(r.portfolioAtHorizon)).toBe(5_473_566);
    expect(Math.round(r.gap)).toBe(4_526_434);
    expect(r.portfolioCovers).toBe(false);
  });

  it("normal SIP: the flat SIP reaches the target exactly, and the increase is over today's SIP", () => {
    expect(Math.round(r.normalSip)).toBe(9_511);
    expect(fvLumpsum(BASE.portfolio, 12, 180) + fvSip(r.normalSip, 12, 180)).toBeCloseTo(BASE.target, 0);
    expect(Math.round(r.sipIncrease)).toBe(4_511);
    expect(Math.round(r.sipIncreasePct ?? 0)).toBe(90);
    expect(r.currentIsEnough).toBe(false);
  });

  it("step-up from the current SIP: the exact % is rounded UP and still reaches the goal", () => {
    expect(r.stepUpExact).toBeCloseTo(11.466, 2);
    expect(r.stepUpRounded).toBe(12);
    const s = r.strategies.stepFromCurrent!;
    expect(s.startSip).toBe(5_000);
    expect(s.stepUpPct).toBe(12);
    expect(s.onTrack).toBe(true);
    // Rounded up, so it gets there a little EARLY: 14 yrs 11 mths.
    expect(s.monthsToGoal).toBe(179);
  });

  it("step-up with a chosen %: the starting SIP reaches the target in the horizon", () => {
    expect(Math.round(r.stepUpStartSip)).toBe(5_470);
    const s = r.strategies.stepChosen;
    expect(fvLumpsum(BASE.portfolio, 12, 180) + fvStepUpSip(s.startSip, 10, 12, 15)).toBeCloseTo(BASE.target, 0);
    expect(s.monthsToGoal).toBe(180);
    expect(Math.round(s.finalYearSip)).toBe(20_773);
    // A step-up pays in more in total than a flat SIP sized for the same goal.
    expect(s.sipToGoal).toBeGreaterThan(r.strategies.normal.sipToGoal);
  });

  it("the current plan falls short and says how long it really takes", () => {
    const c = r.strategies.current;
    expect(c.onTrack).toBe(false);
    expect(Math.round(c.corpusAtHorizon)).toBe(7_853_223);
    expect(c.monthsToGoal).toBe(205); // 17 yrs 1 mth
    expect(formatDuration(c.monthsToGoal)).toBe("17 yrs 1 mth");
  });

  it("year-wise rows run to the horizon and end at each plan's corpus", () => {
    for (const s of Object.values(r.strategies)) {
      expect(s!.rows).toHaveLength(15);
      expect(s!.rows[14].total).toBeCloseTo(s!.corpusAtHorizon, 6);
      expect(s!.rows[0].year).toBe(1);
    }
    // A step-up raises the instalment at the start of year 2, not before.
    const b = r.strategies.stepChosen.rows;
    expect(b[1].monthly).toBeCloseTo(b[0].monthly * 1.1, 6);
  });

  it("a lower return needs a bigger SIP; the used return is in the table", () => {
    expect(r.sensitivity.map((s) => s.ratePct)).toEqual([10, 12, 14]);
    expect(r.sensitivity[0].normalSip).toBeGreaterThan(r.sensitivity[1].normalSip);
    expect(r.sensitivity[1].normalSip).toBeGreaterThan(r.sensitivity[2].normalSip);
    expect(Math.round(r.sensitivity[1].normalSip)).toBe(Math.round(r.normalSip));
  });
});

describe("Goal Gap — edges", () => {
  it("a portfolio that already reaches the goal needs no SIP", () => {
    const r = goalGap({ ...BASE, portfolio: 5_000_000 });
    expect(r.portfolioCovers).toBe(true);
    expect(r.gap).toBe(0);
    expect(r.normalSip).toBe(0);
    expect(r.currentIsEnough).toBe(true);
    expect(r.stepUpRounded).toBe(0);
    // The portfolio alone doubles to ₹1 crore in 73.4 months, so month 74 is the first one at the goal.
    expect(r.strategies.stepChosen.monthsToGoal).toBe(74);
    expect(monthsToTarget({ portfolio: 10_000_000, startSip: 0, stepUpPct: 0, ratePct: 12, target: 10_000_000 })).toBe(0);
  });

  it("a current SIP bigger than needed is enough, with no increase", () => {
    const r = goalGap({ ...BASE, currentSip: 20_000 });
    expect(r.currentIsEnough).toBe(true);
    expect(r.sipIncrease).toBe(0);
    expect(r.strategies.current.onTrack).toBe(true);
  });

  it("no current SIP: step-up from it is not possible, the other plans still work", () => {
    const r = goalGap({ ...BASE, currentSip: 0 });
    expect(r.stepUpExact).toBeNull();
    expect(r.strategies.stepFromCurrent).toBeNull();
    expect(r.sipIncreasePct).toBeNull();
    expect(r.strategies.normal.onTrack).toBe(true);
  });

  it("an impossible step-up is reported as null, not a huge number", () => {
    expect(stepUpPctNeeded(100, 10_000_000, 12, 5)).toBeNull();
  });

  it("monthsToTarget gives up after 60 years", () => {
    expect(monthsToTarget({ portfolio: 0, startSip: 1, stepUpPct: 0, ratePct: 0, target: 1e12 })).toBeNull();
    expect(formatDuration(null)).toBe("60+ yrs");
  });

  it("zero years gives no plan, and a zero return still works", () => {
    const none = goalGap({ ...BASE, years: 0 });
    expect(none.years).toBe(0);
    expect(none.normalSip).toBe(0);
    const flat = goalGap({ ...BASE, ratePct: 0 });
    expect(flat.normalSip).toBeCloseTo((BASE.target - BASE.portfolio) / 180, 6);
  });

  it("formats durations", () => {
    expect(formatDuration(180)).toBe("15 yrs");
    expect(formatDuration(179)).toBe("14 yrs 11 mths");
    expect(formatDuration(1)).toBe("1 mth");
    expect(formatDuration(12)).toBe("1 yr");
  });
});
