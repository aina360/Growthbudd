/**
 * How far a goal is funded today, and once this proposal's lines linked to it
 * go in — PURE, on the goals module's own maths (lib/goal-planning/stored).
 */

import type { ProposalLineItem } from "@/db/schema/proposals";
import type { SnapshotGoal } from "./snapshot";
import { computeStoredGoal } from "@/lib/goal-planning/stored";
import { itemMonthly, itemOneTime } from "./items";

export type GoalEffect = { beforePct: number; afterPct: number; addedMonthly: number; addedOneTime: number };

export function goalEffect(goal: SnapshotGoal | null | undefined, items: Array<ProposalLineItem | any>, now = new Date()): GoalEffect | null {
  if (!goal?.id || !goal.targetAmount || !goal.targetDate) return null;
  let addedMonthly = 0, addedOneTime = 0;
  for (const it of items ?? []) {
    if (it?.kind !== "mf" || it.goalId !== goal.id) continue;
    addedMonthly += itemMonthly(it) ?? 0;
    addedOneTime += itemOneTime(it) ?? 0;
  }
  if (!addedMonthly && !addedOneTime) return null;
  const input = {
    targetAmount: goal.targetAmount,
    targetDate: goal.targetDate,
    currentValue: goal.currentValue ?? 0,
    existingMonthlySip: goal.existingMonthlySip ?? 0,
    expectedReturn: goal.expectedReturn,
    inflationPct: goal.inflationPct,
    stepUpPct: goal.stepUpPct,
    glidePath: goal.glidePath,
  };
  const before = computeStoredGoal(input, { now });
  const after = computeStoredGoal(input, {
    now,
    currentValue: Number(goal.currentValue ?? 0) + addedOneTime,
    existingMonthlySip: Number(goal.existingMonthlySip ?? 0) + addedMonthly,
  });
  return {
    beforePct: Math.round(before.projectedPct),
    afterPct: Math.round(after.projectedPct),
    addedMonthly,
    addedOneTime,
  };
}
