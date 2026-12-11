/**
 * Goal Gap — "the client already has a portfolio and a running SIP; how do we
 * close the gap to the goal?" The advisor's review-meeting calculator.
 *
 * From one set of inputs (existing portfolio, current monthly SIP, target,
 * years, an ASSUMED annual return and a step-up %) it works out:
 *
 *   1. Normal SIP — the flat monthly SIP that, together with the existing
 *      portfolio growing on its own, reaches the target on the target date.
 *   2. SIP increase — how far the current SIP must be raised to that figure.
 *   3. Step-up SIP — (a) the yearly step-up % needed when the client keeps
 *      starting from the current SIP (rounded UP to a whole % so the plan is
 *      practical), and (b) the starting SIP needed for a step-up % the advisor
 *      picks. Each with the time it takes to reach the target.
 *   4. A like-for-like comparison, with year-wise projections, and a small
 *      "what if the return is different" table.
 *
 * CONVENTION — the same as sip360.ts / sip-suite.ts (whose primitives this
 * module reuses): effective monthly rate m = (1 + annual)^(1/12) − 1, SIPs paid
 * at the START of each month (annuity-due), the existing portfolio compounding
 * at the same rate, a step-up raising the monthly SIP at the start of each new
 * year, WHOLE years for the horizon. Every figure is kept unrounded; only the
 * screen rounds. Never import lib/goal-planning/calc (nominal r/12) here.
 *
 * Returns are an ASSUMPTION, not a promise: the screen says so beside every
 * figure that depends on them.
 */

import { fvLumpsum, fvStepUpSip, monthlyRate, requiredSip } from "./sip360";
import { sipProjection, wholeYears } from "./sip-suite";

/** The longest wait the "time to reach the goal" search will look for. */
export const MAX_SEARCH_YEARS = 60;
/** The biggest yearly step-up the "step-up needed" search will suggest. */
export const MAX_STEP_UP_PCT = 100;

export type GoalGapInput = {
  /** Existing portfolio value (₹), invested today and left to grow. */
  portfolio: number;
  /** Monthly SIP the client is already paying (₹). */
  currentSip: number;
  /** Goal corpus (₹). */
  target: number;
  /** Years to the goal (whole years). */
  years: number;
  /** ASSUMED annual return (%). */
  ratePct: number;
  /** Yearly step-up (%) the advisor wants to test for the "chosen step-up" plan. */
  stepUpPct: number;
};

/** Value of the existing portfolio after `years` whole years. */
export function portfolioValue(portfolio: number, ratePct: number, years: number): number {
  return fvLumpsum(Math.max(0, portfolio), ratePct, years * 12);
}

/** SIP paid in the first `months` months of a (step-up) SIP. */
export function sipPaid(startSip: number, stepUpPct: number, months: number): number {
  if (!(startSip > 0) || months <= 0) return 0;
  const s = stepUpPct / 100;
  let total = 0;
  for (let mo = 0; mo < months; mo++) total += startSip * Math.pow(1 + s, Math.floor(mo / 12));
  return total;
}

/**
 * First month in which portfolio + SIP reaches `target`, month by month, or
 * null when it does not within MAX_SEARCH_YEARS. 0 when the portfolio is
 * already there.
 */
export function monthsToTarget(input: {
  portfolio: number;
  startSip: number;
  stepUpPct: number;
  ratePct: number;
  target: number;
}): number | null {
  const { target } = input;
  let balance = Math.max(0, input.portfolio);
  if (balance >= target) return 0;
  const m = monthlyRate(input.ratePct);
  const s = input.stepUpPct / 100;
  const limit = MAX_SEARCH_YEARS * 12;
  // A hair under the target counts: the SIP sized for exactly the target must
  // not read "one month late" because of floating-point dust.
  const goal = target * (1 - 1e-9);
  for (let mo = 0; mo < limit; mo++) {
    const pay = input.startSip > 0 ? input.startSip * Math.pow(1 + s, Math.floor(mo / 12)) : 0;
    balance = (balance + pay) * (1 + m);
    if (balance >= goal) return mo + 1;
  }
  return null;
}

/**
 * The yearly step-up % that, starting from `startSip`, makes the SIP leg alone
 * grow to `gap` in `years`. 0 when a flat SIP is already enough; null when no
 * step-up up to MAX_STEP_UP_PCT can do it (or there is no SIP to step up).
 */
export function stepUpPctNeeded(startSip: number, gap: number, ratePct: number, years: number): number | null {
  if (!(gap > 0)) return 0;
  if (!(startSip > 0) || years <= 0) return null;
  if (fvStepUpSip(startSip, 0, ratePct, years) >= gap) return 0;
  if (fvStepUpSip(startSip, MAX_STEP_UP_PCT, ratePct, years) < gap) return null;
  let lo = 0;
  let hi = MAX_STEP_UP_PCT;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (fvStepUpSip(startSip, mid, ratePct, years) < gap) lo = mid;
    else hi = mid;
  }
  return hi;
}

export type GoalGapRow = {
  year: number;
  /** Monthly SIP during this year. */
  monthly: number;
  /** SIP paid in this year (12 × monthly). */
  annual: number;
  /** SIP paid up to the end of this year. */
  invested: number;
  /** Value of the SIP leg at the end of this year. */
  sipValue: number;
  /** Value of the existing portfolio at the end of this year. */
  portfolioValue: number;
  /** Total corpus at the end of this year. */
  total: number;
};

export type StrategyKey = "current" | "normal" | "stepFromCurrent" | "stepChosen";

export type Strategy = {
  key: StrategyKey;
  label: string;
  /** Monthly SIP in year 1. */
  startSip: number;
  /** Yearly step-up (%), 0 for a flat SIP. */
  stepUpPct: number;
  /** Monthly SIP in the last year of the horizon. */
  finalYearSip: number;
  /** Months to reach the target; null = not within MAX_SEARCH_YEARS. */
  monthsToGoal: number | null;
  /** SIP paid until the goal is reached (over the whole horizon if it never is). */
  sipToGoal: number;
  /** SIP paid over the horizon. */
  sipOverHorizon: number;
  /** Total corpus at the end of the horizon. */
  corpusAtHorizon: number;
  /** Corpus at the horizon less the target (negative = short). */
  surplus: number;
  /** Reaches the target within the horizon. */
  onTrack: boolean;
  rows: GoalGapRow[];
};

function buildStrategy(
  input: GoalGapInput,
  years: number,
  key: StrategyKey,
  label: string,
  startSip: number,
  stepUpPct: number,
): Strategy {
  const proj = sipProjection(startSip, stepUpPct > 0 ? { mode: "pct", pct: stepUpPct } : null, years, [input.ratePct]);
  let invested = 0;
  const rows: GoalGapRow[] = proj.rows.map((r) => {
    invested += r.annual;
    const pv = portfolioValue(input.portfolio, input.ratePct, r.year);
    return {
      year: r.year,
      monthly: r.monthly,
      annual: r.annual,
      invested,
      sipValue: r.values[0],
      portfolioValue: pv,
      total: r.values[0] + pv,
    };
  });
  const corpusAtHorizon = rows.length ? rows[rows.length - 1].total : portfolioValue(input.portfolio, input.ratePct, years);
  const months = monthsToTarget({
    portfolio: input.portfolio, startSip, stepUpPct, ratePct: input.ratePct, target: input.target,
  });
  const surplus = corpusAtHorizon - input.target;
  return {
    key,
    label,
    startSip,
    stepUpPct,
    finalYearSip: startSip * Math.pow(1 + stepUpPct / 100, Math.max(0, years - 1)),
    monthsToGoal: months,
    sipToGoal: sipPaid(startSip, stepUpPct, months ?? years * 12),
    sipOverHorizon: proj.invested,
    corpusAtHorizon,
    surplus,
    // Tolerance for floating-point dust on the exactly-sized plans.
    onTrack: surplus >= -input.target * 1e-9,
    rows,
  };
}

export type GoalGapSensitivity = {
  ratePct: number;
  /** Flat monthly SIP needed to reach the target in the horizon. */
  normalSip: number;
  /** Starting SIP needed with the chosen yearly step-up. */
  stepUpStartSip: number;
  /** Corpus the CURRENT plan (portfolio + current SIP) reaches at the horizon. */
  currentCorpus: number;
};

export type GoalGapResult = {
  years: number;
  /** The existing portfolio, grown to the horizon on its own. */
  portfolioAtHorizon: number;
  /** What the SIP leg must build: target less the portfolio's own growth (≥ 0). */
  gap: number;
  /** The portfolio alone reaches the target — no SIP needed. */
  portfolioCovers: boolean;
  /** Flat monthly SIP needed (the "normal SIP"). */
  normalSip: number;
  /** Extra monthly SIP over the current one (≥ 0). */
  sipIncrease: number;
  /** The increase as a % of the current SIP; null with no current SIP. */
  sipIncreasePct: number | null;
  /** The current SIP is already more than the flat SIP needed. */
  currentIsEnough: boolean;
  /** Step-up % that closes the gap from the CURRENT SIP, exact; null = not possible. */
  stepUpExact: number | null;
  /** …rounded UP to a whole % (the practical figure); null = not possible. */
  stepUpRounded: number | null;
  /** Starting SIP needed for the chosen step-up %. */
  stepUpStartSip: number;
  /** The four plans, in the order they are compared. */
  strategies: {
    current: Strategy;
    normal: Strategy;
    stepFromCurrent: Strategy | null;
    stepChosen: Strategy;
  };
  sensitivity: GoalGapSensitivity[];
};

/** Everything the screen needs, from one input. */
export function goalGap(raw: GoalGapInput): GoalGapResult {
  const years = wholeYears(raw.years);
  const input: GoalGapInput = {
    ...raw,
    portfolio: Math.max(0, raw.portfolio),
    currentSip: Math.max(0, raw.currentSip),
    stepUpPct: Math.max(0, raw.stepUpPct),
  };
  const { ratePct, target } = input;

  const portfolioAtHorizon = portfolioValue(input.portfolio, ratePct, years);
  const gap = Math.max(0, target - portfolioAtHorizon);
  const portfolioCovers = target > 0 && gap === 0;

  const normalSip = gap > 0 && years > 0 ? requiredSip(gap, ratePct, years * 12) : 0;
  const sipIncrease = Math.max(0, normalSip - input.currentSip);
  const currentIsEnough = normalSip <= input.currentSip + 1e-9;

  const stepUpExact = stepUpPctNeeded(input.currentSip, gap, ratePct, years);
  // Round UP so the practical figure never falls short of the goal.
  const stepUpRounded = stepUpExact == null ? null : Math.max(0, Math.ceil(stepUpExact - 1e-9));

  const perRupee = gap > 0 && years > 0 ? fvStepUpSip(1, input.stepUpPct, ratePct, years) : 0;
  const stepUpStartSip = perRupee > 0 ? gap / perRupee : 0;

  const strategies = {
    current: buildStrategy(input, years, "current", "Continue the current SIP", input.currentSip, 0),
    normal: buildStrategy(input, years, "normal", "Normal SIP, raised", normalSip, 0),
    stepFromCurrent:
      stepUpRounded == null
        ? null
        : buildStrategy(input, years, "stepFromCurrent", "Step-up from the current SIP", input.currentSip, Math.max(0, stepUpRounded)),
    stepChosen: buildStrategy(input, years, "stepChosen", "Step-up, new starting SIP", stepUpStartSip, input.stepUpPct),
  };

  const sensitivity: GoalGapSensitivity[] = [ratePct - 2, ratePct, ratePct + 2]
    .filter((r) => r >= 0)
    .map((r) => {
      const g = Math.max(0, target - portfolioValue(input.portfolio, r, years));
      const per1 = g > 0 && years > 0 ? fvStepUpSip(1, input.stepUpPct, r, years) : 0;
      return {
        ratePct: r,
        normalSip: g > 0 && years > 0 ? requiredSip(g, r, years * 12) : 0,
        stepUpStartSip: per1 > 0 ? g / per1 : 0,
        currentCorpus: portfolioValue(input.portfolio, r, years) + sipProjection(input.currentSip, null, years, [r]).fv[0],
      };
    });

  return {
    years,
    portfolioAtHorizon,
    gap,
    portfolioCovers,
    normalSip,
    sipIncrease,
    sipIncreasePct: input.currentSip > 0 ? (sipIncrease / input.currentSip) * 100 : null,
    currentIsEnough,
    stepUpExact,
    stepUpRounded,
    stepUpStartSip,
    strategies,
    sensitivity,
  };
}

/** "15 yrs", "14 yrs 3 mths", "8 mths"; null (never within the search) is "60+ yrs". */
export function formatDuration(months: number | null): string {
  if (months == null) return `${MAX_SEARCH_YEARS}+ yrs`;
  const y = Math.floor(months / 12);
  const mo = months % 12;
  if (y === 0) return `${mo} mth${mo === 1 ? "" : "s"}`;
  if (mo === 0) return `${y} yr${y === 1 ? "" : "s"}`;
  return `${y} yr${y === 1 ? "" : "s"} ${mo} mth${mo === 1 ? "" : "s"}`;
}
