/**
 * Goal to effort — turns a multi-year SIP and AUM goal into the two numbers that
 * run a week: client meetings a week and relationship managers (RMs) needed.
 * Pure maths, no React, no data. All money is in RUPEES.
 *
 * How it works (the plain version, shown on screen too):
 *  - SIP goal: the SIP book has to grow from today's figure to the target. Some
 *    SIPs stop every year, so the new SIPs we add must also cover those. The
 *    book is taken as the average of today and the target for that loss.
 *      new SIP per month = (target - today) + stoppage % x average book x years
 *    New SIP clients = that / average SIP amount. Meetings = clients x meetings per client.
 *  - AUM goal: today's AUM grows with the market on its own. What is left to
 *    reach the target has to be raised as lumpsums, and part of what we raise
 *    is redeemed again (redemption % x years of what we raise).
 *      raised = (target - today x (1 + market %)^years) / (1 - redemption % x years)
 *    Deals = raised / average lumpsum. Meetings = deals x meetings per deal.
 *  - Meetings a week = all meetings / (years x working weeks).
 *    RMs = meetings a week / (meetings one RM does x share that is sales work), rounded up.
 *
 * The example figures from the reference sheet this was built from are pinned
 * in tests/evaluation-goal-to-effort.test.ts.
 */

export type GoalToEffortInputs = {
  years: number;
  weeksPerYear: number;
  // SIP goal (rupees a month)
  currentSip: number;
  targetSip: number;
  sipTicket: number;
  meetingsPerSipClient: number;
  sipStopPct: number;
  // AUM goal (rupees)
  currentAum: number;
  targetAum: number;
  marketPct: number;
  redemptionPct: number;
  lumpsumTicket: number;
  meetingsPerDeal: number;
  // Team
  meetingsPerRmWeek: number;
  productivityPct: number;
  rmsToday: number;
};

export const DEFAULT_GOAL_TO_EFFORT: GoalToEffortInputs = {
  years: 5,
  weeksPerYear: 45,
  currentSip: 83_400_000,
  targetSip: 510_000_000,
  sipTicket: 10_000,
  meetingsPerSipClient: 2,
  sipStopPct: 10,
  currentAum: 14_050_000_000,
  targetAum: 75_000_000_000,
  marketPct: 10,
  redemptionPct: 5,
  lumpsumTicket: 3_000_000,
  meetingsPerDeal: 3,
  meetingsPerRmWeek: 25,
  productivityPct: 60,
  rmsToday: 10,
};

export type Plan = {
  /** New SIP rupees a month to add over the whole period. */
  sipToAdd: number;
  newSipClients: number;
  sipMeetings: number;
  /** AUM to raise as lumpsums over the whole period. */
  aumToRaise: number;
  lumpsumDeals: number;
  aumMeetings: number;
  totalMeetings: number;
  meetingsPerWeek: number;
  /** Sales meetings one RM really does in a week (meetings x productivity). */
  effectivePerRm: number;
  rmsNeeded: number;
};

export type PlanResult = { ok: true; plan: Plan } | { ok: false; reason: string };

/** The reason an input set cannot be worked out, or null when it can. */
export function problemWith(i: GoalToEffortInputs): string | null {
  if (!(i.years >= 1)) return "Enter at least 1 year.";
  if (!(i.weeksPerYear >= 1 && i.weeksPerYear <= 52)) return "Working weeks in a year must be between 1 and 52.";
  if (!(i.sipTicket > 0)) return "Enter the average SIP amount.";
  if (!(i.lumpsumTicket > 0)) return "Enter the average lumpsum amount.";
  if (!(i.meetingsPerRmWeek > 0)) return "Enter how many meetings one RM does in a week.";
  if (!(i.productivityPct > 0 && i.productivityPct <= 100)) return "The sales share must be between 1% and 100%.";
  if (i.redemptionPct / 100 * i.years >= 0.8) {
    return "Redemptions over this many years add up to 80% or more, so the plan cannot be worked out. Lower the redemption rate or the number of years.";
  }
  return null;
}

export function workOutPlan(i: GoalToEffortInputs): PlanResult {
  const reason = problemWith(i);
  if (reason) return { ok: false, reason };

  const avgSipBook = (i.currentSip + i.targetSip) / 2;
  const sipToAdd = Math.max(0, i.targetSip - i.currentSip + (i.sipStopPct / 100) * avgSipBook * i.years);
  const newSipClients = sipToAdd / i.sipTicket;
  const sipMeetings = newSipClients * i.meetingsPerSipClient;

  const grownByMarket = i.currentAum * Math.pow(1 + i.marketPct / 100, i.years);
  const aumToRaise = Math.max(0, (i.targetAum - grownByMarket) / (1 - (i.redemptionPct / 100) * i.years));
  const lumpsumDeals = aumToRaise / i.lumpsumTicket;
  const aumMeetings = lumpsumDeals * i.meetingsPerDeal;

  const totalMeetings = sipMeetings + aumMeetings;
  const meetingsPerWeek = totalMeetings / (i.years * i.weeksPerYear);
  const effectivePerRm = (i.meetingsPerRmWeek * i.productivityPct) / 100;
  // The 1e-9 keeps a figure that is exactly whole (say 55.0) from tipping to 56.
  const rmsNeeded = Math.ceil(meetingsPerWeek / effectivePerRm - 1e-9);

  return {
    ok: true,
    plan: {
      sipToAdd, newSipClients, sipMeetings,
      aumToRaise, lumpsumDeals, aumMeetings,
      totalMeetings, meetingsPerWeek, effectivePerRm,
      rmsNeeded: Math.max(0, rmsNeeded),
    },
  };
}

// ── Tough case / your numbers / good case ────────────────────────────────────

export type ScenarioKey = "tough" | "yours" | "good";

/**
 * Same goal in three situations. Tough: slower closing, smaller amounts, a weaker
 * market and more clients leaving. Good: the opposite. Plain, round shifts so the
 * advisor can say them out loud.
 */
export const SCENARIO_SHIFTS: Record<ScenarioKey, {
  label: string; blurb: string;
  extraMeetings: number; amountFactor: number; marketShift: number; leakageShift: number;
}> = {
  tough: {
    label: "Tough case",
    blurb: "1 more meeting to close, amounts 15% smaller, market 3% lower a year, 3% more clients leaving",
    extraMeetings: 1, amountFactor: 0.85, marketShift: -3, leakageShift: 3,
  },
  yours: { label: "Your numbers", blurb: "Exactly what you entered", extraMeetings: 0, amountFactor: 1, marketShift: 0, leakageShift: 0 },
  good: {
    label: "Good case",
    blurb: "1 less meeting to close, amounts 30% bigger, market 2% higher a year",
    extraMeetings: -1, amountFactor: 1.3, marketShift: 2, leakageShift: 0,
  },
};

const atLeast = (n: number, min: number) => Math.max(min, n);

function shifted(i: GoalToEffortInputs, k: ScenarioKey): GoalToEffortInputs {
  const s = SCENARIO_SHIFTS[k];
  return {
    ...i,
    meetingsPerSipClient: atLeast(i.meetingsPerSipClient + s.extraMeetings, 1),
    meetingsPerDeal: atLeast(i.meetingsPerDeal + s.extraMeetings, 1),
    sipTicket: i.sipTicket * s.amountFactor,
    lumpsumTicket: i.lumpsumTicket * s.amountFactor,
    marketPct: i.marketPct + s.marketShift,
    sipStopPct: atLeast(i.sipStopPct + s.leakageShift, 0),
    redemptionPct: atLeast(i.redemptionPct + s.leakageShift, 0),
  };
}

export function scenarios(i: GoalToEffortInputs): { key: ScenarioKey; label: string; blurb: string; rmsNeeded: number; meetingsPerWeek: number }[] {
  const out: { key: ScenarioKey; label: string; blurb: string; rmsNeeded: number; meetingsPerWeek: number }[] = [];
  for (const key of ["tough", "yours", "good"] as ScenarioKey[]) {
    const r = workOutPlan(shifted(i, key));
    if (!r.ok) continue;
    out.push({ key, label: SCENARIO_SHIFTS[key].label, blurb: SCENARIO_SHIFTS[key].blurb, rmsNeeded: r.plan.rmsNeeded, meetingsPerWeek: r.plan.meetingsPerWeek });
  }
  return out;
}

// ── What moves the needle ────────────────────────────────────────────────────

export type Lever = {
  key: string;
  label: string;
  rmsNeeded: number;
  meetingsPerWeek: number;
  /** RMs saved against your plan (positive = fewer RMs needed). */
  rmsSaved: number;
  /** Meetings a week saved against your plan. */
  meetingsSaved: number;
};

const LEVERS: { key: string; label: string; apply: (i: GoalToEffortInputs) => GoalToEffortInputs }[] = [
  {
    key: "close",
    label: "Close faster (1 less meeting per client or deal)",
    apply: (i) => ({ ...i, meetingsPerSipClient: atLeast(i.meetingsPerSipClient - 1, 1), meetingsPerDeal: atLeast(i.meetingsPerDeal - 1, 1) }),
  },
  {
    key: "ticket",
    label: "Bigger average amount (20% more)",
    apply: (i) => ({ ...i, sipTicket: i.sipTicket * 1.2, lumpsumTicket: i.lumpsumTicket * 1.2 }),
  },
  {
    key: "productivity",
    label: "RMs spend more time selling (10 points more)",
    apply: (i) => ({ ...i, productivityPct: Math.min(100, i.productivityPct + 10) }),
  },
  {
    key: "leakage",
    label: "Fewer clients leaving (3 points less stoppage and redemption)",
    apply: (i) => ({ ...i, sipStopPct: atLeast(i.sipStopPct - 3, 0), redemptionPct: atLeast(i.redemptionPct - 3, 0) }),
  },
  {
    key: "capacity",
    label: "Each RM does 2 more meetings a week",
    apply: (i) => ({ ...i, meetingsPerRmWeek: i.meetingsPerRmWeek + 2 }),
  },
  {
    key: "market",
    label: "Market does better (2% more a year)",
    apply: (i) => ({ ...i, marketPct: i.marketPct + 2 }),
  },
];

/** Each change on its own, biggest saving first. */
export function levers(i: GoalToEffortInputs, base: Plan): Lever[] {
  const rows: Lever[] = [];
  for (const l of LEVERS) {
    const r = workOutPlan(l.apply(i));
    if (!r.ok) continue;
    rows.push({
      key: l.key,
      label: l.label,
      rmsNeeded: r.plan.rmsNeeded,
      meetingsPerWeek: r.plan.meetingsPerWeek,
      rmsSaved: base.rmsNeeded - r.plan.rmsNeeded,
      meetingsSaved: base.meetingsPerWeek - r.plan.meetingsPerWeek,
    });
  }
  return rows.sort((a, b) => b.rmsSaved - a.rmsSaved || b.meetingsSaved - a.meetingsSaved);
}

// ── Year by year ─────────────────────────────────────────────────────────────

export type YearRow = { year: number; meetings: number; newSipClients: number; aumRaised: number };

/** A steady pace: the same share of the work every year, shown as a running total. */
export function milestones(i: GoalToEffortInputs, p: Plan): YearRow[] {
  const rows: YearRow[] = [];
  const n = Math.max(1, Math.round(i.years));
  for (let y = 1; y <= n; y++) {
    const share = y / n;
    rows.push({ year: y, meetings: p.totalMeetings * share, newSipClients: p.newSipClients * share, aumRaised: p.aumToRaise * share });
  }
  return rows;
}

/** Everything the screen and the PDF show, worked out once. */
export function goalToEffort(i: GoalToEffortInputs):
  | { ok: false; reason: string }
  | { ok: true; plan: Plan; hire: number; scenarios: ReturnType<typeof scenarios>; levers: Lever[]; years: YearRow[] } {
  const r = workOutPlan(i);
  if (!r.ok) return r;
  return {
    ok: true,
    plan: r.plan,
    hire: Math.max(0, r.plan.rmsNeeded - Math.max(0, Math.round(i.rmsToday))),
    scenarios: scenarios(i),
    levers: levers(i, r.plan),
    years: milestones(i, r.plan),
  };
}
