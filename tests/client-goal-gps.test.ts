import { describe, expect, it } from "vitest";
import { computeGoal, fvLumpsum, fvSip } from "@/lib/goal-planning/calc";
import { arrivalSentence, monthsToReach, projection, sipToReach, spanLabel, valueAfter, verdict } from "@/lib/client-portal/goal-gps";

describe("goal GPS maths", () => {
  it("today's plan is the CRM's projection (flat SIP)", () => {
    const p = { value: 500000, sip: 20000, ratePct: 12 };
    expect(valueAfter(p, 54)).toBeCloseTo(fvLumpsum(500000, 12, 54) + fvSip(20000, 12, 54), 4);
  });

  it("the monthly walk agrees with the closed form", () => {
    const p = { value: 300000, sip: 15000, ratePct: 10, stepUpPct: 10 };
    const eta = monthsToReach(p, 2500000)!;
    expect(valueAfter(p, eta)).toBeGreaterThanOrEqual(2500000 - 1);
    expect(valueAfter(p, eta - 1)).toBeLessThan(2500000);
  });

  it("the SIP needed lands on the target date", () => {
    const sip = sipToReach({ value: 200000, ratePct: 12 }, 3500000, 120);
    expect(sip % 100).toBe(0);
    expect(valueAfter({ value: 200000, sip, ratePct: 12 }, 120)).toBeGreaterThanOrEqual(3500000);
    expect(valueAfter({ value: 200000, sip: sip - 100, ratePct: 12 }, 120)).toBeLessThan(3500000);
  });

  it("status matches computeGoal for on track, behind and reached", () => {
    for (const [value, sip, target, months] of [[500000, 20000, 3500000, 54], [500000, 5000, 3500000, 54], [700000, 0, 600000, 12], [0, 0, 100000, 24]]) {
      const v = verdict({ value, sip, ratePct: 12 }, target, months);
      const c = computeGoal({ futureTarget: target, currentValue: value, existingMonthlySip: sip, monthsLeft: months, expectedReturnPct: 12 });
      const crm = { achieved: "reached", on_track: "on_track", behind_track: "behind", not_started: "not_started" }[c.status];
      expect(v.state).toBe(crm);
    }
  });

  it("a behind goal says how much more a month", () => {
    const v = verdict({ value: 100000, sip: 5000, ratePct: 12 }, 2000000, 96);
    expect(v.state).toBe("behind");
    expect(v.shortPerMonth).toBe(v.sipNeeded - 5000);
    expect(v.earlyBy!).toBeLessThan(0);
  });

  it("projection has yearly points and the last month", () => {
    const pts = projection({ value: 1000, sip: 100, ratePct: 12 }, 30);
    expect(pts.map((x) => x.month)).toEqual([0, 12, 24, 30]);
  });

  it("words read naturally", () => {
    expect(spanLabel(1)).toBe("1 month");
    expect(spanLabel(14)).toBe("1 year 2 months");
    expect(spanLabel(-24)).toBe("2 years");
    const from = new Date(Date.UTC(2026, 11, 1));
    expect(arrivalSentence({ state: "on_track", etaMonths: 53, earlyBy: 1, sipNeeded: 0, shortPerMonth: 0, atTargetDate: 0 }, from)).toBe("You arrive in May 2031, 1 month early.");
    expect(arrivalSentence({ state: "behind", etaMonths: null, earlyBy: null, sipNeeded: 1, shortPerMonth: 1, atTargetDate: 0 }, from)).toMatch(/not reached/);
  });
});
