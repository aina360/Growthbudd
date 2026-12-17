/**
 * Goal GPS maths for the client login: when a goal is reached on a plan, what
 * SIP reaches it on time, and the path in between. Plain module — no DB, no
 * React — so the page, the what-if panel and the tests share one formula.
 *
 * It is the CRM's own goal maths (lib/goal-planning/calc): monthly rate =
 * yearly return ÷ 12, a SIP paid at the start of the month, a step-up applied
 * every 12 months. Today's plan has no step-up, as computeGoal() assumes, so
 * the status a client sees is the status their RM sees.
 */
import { fvLumpsum, fvStepUpSip, requiredStepUpSip } from "@/lib/goal-planning/calc";

/** 50 years: past this a plan "does not get there". */
export const MAX_MONTHS = 600;

export type Plan = {
  /** What the goal holds today. */
  value: number;
  /** Monthly SIP going into it. */
  sip: number;
  /** Assumed yearly return, %. */
  ratePct: number;
  /** Yearly SIP increase, %. */
  stepUpPct?: number;
};

/** Value of a plan after `months`. */
export function valueAfter(p: Plan, months: number): number {
  if (months <= 0) return Math.max(0, p.value);
  return fvLumpsum(Math.max(0, p.value), p.ratePct, months) + fvStepUpSip(Math.max(0, p.sip), p.ratePct, months, p.stepUpPct ?? 0);
}

/** Months until the plan holds `target`: 0 if it already does, null if not within MAX_MONTHS. */
export function monthsToReach(p: Plan, target: number, cap = MAX_MONTHS): number | null {
  if (target <= 0 || p.value >= target) return 0;
  const m = p.ratePct / 100 / 12;
  const s = (p.stepUpPct ?? 0) / 100;
  let v = Math.max(0, p.value);
  for (let k = 0; k < cap; k++) {
    const sip = Math.max(0, p.sip) * Math.pow(1 + s, Math.floor(k / 12));
    v = (v + sip) * (1 + m);
    if (v >= target - 0.5) return k + 1;
  }
  return null;
}

/** Monthly SIP (first year's, when it steps up) that reaches `target` in `months`, rounded up to ₹100. */
export function sipToReach(p: Omit<Plan, "sip">, target: number, months: number): number {
  if (months <= 0) return 0;
  const need = requiredStepUpSip(target, Math.max(0, p.value), p.ratePct, months, p.stepUpPct ?? 0);
  return need <= 0 ? 0 : Math.ceil(need / 100) * 100;
}

/** Points for a chart: one a year, plus the last month. */
export function projection(p: Plan, months: number): Array<{ month: number; value: number }> {
  const out: Array<{ month: number; value: number }> = [];
  const n = Math.max(0, Math.min(months, MAX_MONTHS));
  for (let k = 0; k <= n; k += 12) out.push({ month: k, value: valueAfter(p, k) });
  if (n % 12 !== 0) out.push({ month: n, value: valueAfter(p, n) });
  return out;
}

export type GoalState = "reached" | "on_track" | "behind" | "not_started";

export type Verdict = {
  state: GoalState;
  /** Months from today until the target, on this plan (null: not within 50 years). */
  etaMonths: number | null;
  /** + early, − late, against the target date (null when it never gets there). */
  earlyBy: number | null;
  /** The SIP that arrives on time, and how much that is over the current one. */
  sipNeeded: number;
  shortPerMonth: number;
  /** What the plan holds at the target date. */
  atTargetDate: number;
};

/** The verdict on a plan for a goal `monthsLeft` away. */
export function verdict(p: Plan, target: number, monthsLeft: number): Verdict {
  const months = Math.max(0, Math.round(monthsLeft));
  const atTargetDate = valueAfter(p, months);
  if (target > 0 && p.value >= target) {
    return { state: "reached", etaMonths: 0, earlyBy: months, sipNeeded: 0, shortPerMonth: 0, atTargetDate };
  }
  const etaMonths = monthsToReach(p, target);
  const sipNeeded = sipToReach(p, target, months);
  const shortPerMonth = Math.max(0, sipNeeded - p.sip);
  const state: GoalState =
    p.value <= 0 && p.sip <= 0 ? "not_started" : atTargetDate >= target - 0.5 ? "on_track" : "behind";
  return {
    state, etaMonths, earlyBy: etaMonths == null ? null : months - etaMonths,
    sipNeeded, shortPerMonth: state === "on_track" ? 0 : shortPerMonth, atTargetDate,
  };
}

/** "Jun 2031" for a month `offset` months after `from`. */
export function monthLabel(from: Date, offset: number): string {
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + offset, 1));
  return d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** "2 years 3 months", "1 month", "now". */
export function spanLabel(months: number): string {
  const m = Math.abs(Math.round(months));
  if (m === 0) return "now";
  const y = Math.floor(m / 12);
  const r = m % 12;
  const part = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [y ? part(y, "year") : null, r ? part(r, "month") : null].filter(Boolean).join(" ");
}

/** One sentence for a plan's outcome, used by the goal page and its what-if panel. */
export function arrivalSentence(v: Verdict, from: Date): string {
  if (v.state === "reached") return "This goal is reached.";
  if (v.etaMonths == null) return "On this plan the goal is not reached within 50 years.";
  const when = monthLabel(from, v.etaMonths);
  if (v.earlyBy == null || v.earlyBy === 0) return `You arrive in ${when}, right on time.`;
  return v.earlyBy > 0
    ? `You arrive in ${when}, ${spanLabel(v.earlyBy)} early.`
    : `You arrive in ${when}, ${spanLabel(v.earlyBy)} late.`;
}
