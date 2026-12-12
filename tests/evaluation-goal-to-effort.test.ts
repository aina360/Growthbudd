import { describe, expect, it } from "vitest";
import {
  DEFAULT_GOAL_TO_EFFORT, goalToEffort, workOutPlan, problemWith,
} from "@/lib/evaluation/goal-to-effort";
import { goalToEffortPayload, goalToEffortSummary } from "@/lib/evaluation/pdf-blocks";

const run = (over: Partial<typeof DEFAULT_GOAL_TO_EFFORT> = {}) => {
  const r = goalToEffort({ ...DEFAULT_GOAL_TO_EFFORT, ...over });
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe("goal to effort — the reference sheet's example", () => {
  it("answers 821 meetings a week and 55 RMs, 45 to hire", () => {
    const r = run();
    expect(Math.round(r.plan.meetingsPerWeek)).toBe(821);
    expect(r.plan.rmsNeeded).toBe(55);
    expect(r.hire).toBe(45);
  });

  it("works out the SIP and AUM legs", () => {
    const { plan } = run();
    expect(Math.round(plan.newSipClients)).toBe(57_495);
    expect(Math.round(plan.aumToRaise / 1e7 * 100) / 100).toBe(6982.98); // crore
    expect(Math.round(plan.totalMeetings)).toBe(184_820);
  });

  it("year by year is a running total at a steady pace", () => {
    const { years } = run();
    expect(years).toHaveLength(5);
    expect(Math.round(years[0].meetings)).toBe(36_964);
    expect(Math.round(years[1].meetings)).toBe(73_928);
    expect(Math.round(years[4].meetings)).toBe(184_820);
    expect(Math.round(years[0].newSipClients)).toBe(11_499);
    expect(Math.round(years[0].aumRaised / 1e7 * 100) / 100).toBe(1396.6);
  });

  it("the three cases need 108, 55 and 24 RMs", () => {
    const { scenarios } = run();
    expect(scenarios.map((s) => [s.key, s.rmsNeeded])).toEqual([["tough", 108], ["yours", 55], ["good", 24]]);
    expect(Math.round(scenarios[0].meetingsPerWeek)).toBe(1614);
    expect(Math.round(scenarios[2].meetingsPerWeek)).toBe(349);
  });

  it("ranks the six changes by RMs saved, with the sheet's figures", () => {
    const { levers } = run();
    expect(levers.map((l) => [l.key, l.rmsNeeded, l.rmsSaved])).toEqual([
      ["close", 31, 24], ["ticket", 46, 9], ["productivity", 47, 8],
      ["leakage", 49, 6], ["capacity", 51, 4], ["market", 54, 1],
    ]);
    const m = (k: string) => Math.round(levers.find((l) => l.key === k)!.meetingsPerWeek);
    expect(m("close")).toBe(462);
    expect(m("ticket")).toBe(685);
    expect(m("leakage")).toBe(730);
    expect(m("market")).toBe(809);
  });
});

describe("goal to effort — edges", () => {
  it("never asks to hire when there are enough RMs", () => {
    expect(run({ rmsToday: 80 }).hire).toBe(0);
  });

  it("a goal already reached needs no meetings", () => {
    const r = run({ targetSip: 1, currentSip: 10_000_000, sipStopPct: 0, targetAum: 1, marketPct: 10 });
    expect(r.plan.totalMeetings).toBe(0);
    expect(r.plan.rmsNeeded).toBe(0);
  });

  it("refuses inputs it cannot work out, and says why", () => {
    expect(problemWith({ ...DEFAULT_GOAL_TO_EFFORT, years: 0 })).toMatch(/year/i);
    expect(problemWith({ ...DEFAULT_GOAL_TO_EFFORT, sipTicket: 0 })).toMatch(/SIP amount/);
    expect(problemWith({ ...DEFAULT_GOAL_TO_EFFORT, productivityPct: 0 })).toMatch(/1% and 100%/);
    expect(problemWith({ ...DEFAULT_GOAL_TO_EFFORT, redemptionPct: 20, years: 5 })).toMatch(/Redemptions/);
    expect(workOutPlan({ ...DEFAULT_GOAL_TO_EFFORT, lumpsumTicket: 0 }).ok).toBe(false);
  });

  it("a whole figure is not rounded up to the next RM", () => {
    // 450 sales meetings a week at 15 a RM (25 x 60%) is exactly 30 RMs, not 31
    const r = run({
      years: 1, weeksPerYear: 1, currentSip: 0, targetSip: 450_000, sipTicket: 1_000, meetingsPerSipClient: 1,
      sipStopPct: 0, currentAum: 0, targetAum: 0, redemptionPct: 0,
    });
    expect(r.plan.meetingsPerWeek).toBe(450);
    expect(r.plan.rmsNeeded).toBe(30);
  });
});

describe("goal to effort — PDF and copy", () => {
  it("builds the PDF blocks from the result", () => {
    const p = goalToEffortPayload(DEFAULT_GOAL_TO_EFFORT)!;
    expect(p.calcName).toBe("Goal to effort");
    const stats = p.blocks.filter((b) => b.type === "stat");
    expect(stats.map((s: any) => s.value)).toEqual(["821", "55"]);
    const text = JSON.stringify(p.blocks);
    expect(text).toContain("Hire 45 more");
    expect(text).toContain("Year 5");
  });

  it("returns nothing when the inputs cannot be worked out", () => {
    expect(goalToEffortPayload({ ...DEFAULT_GOAL_TO_EFFORT, years: 0 })).toBeNull();
    expect(goalToEffortSummary({ ...DEFAULT_GOAL_TO_EFFORT, years: 0 })).toBeNull();
  });

  it("the copied summary leads with the two numbers", () => {
    const t = goalToEffortSummary(DEFAULT_GOAL_TO_EFFORT)!;
    expect(t).toContain("Client meetings a week: 821");
    expect(t).toContain("RMs needed: 55 (you have 10, hire 45 more)");
  });
});
