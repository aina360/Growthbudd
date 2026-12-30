/**
 * Insurance targets against premium booked, per person, for a month. The
 * target is the person's yearly "Insurance business" figure from Settings →
 * Targets & quota (kra_targets), a twelfth of it for a month; the premium is
 * counted as the Business report counts it.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { fyLabelOf } from "@/lib/dashboard/insurance/window";
import { readInsQuery, runInsuranceReport } from "./engine";
import { registerSeesAll } from "@/lib/insurance/register-access";

export type TargetRow = {
  id: string; name: string;
  monthTarget: number | null; monthDone: number; monthPct: number | null; policies: number;
  yearTarget: number | null; yearDone: number; yearPct: number | null;
};
const pct = (done: number, target: number | null) => (target ? Math.round((done / target) * 100) : null);

/** 1 April of the financial year the month falls in. */
export const fyStartOfMonth = (month: string) => `${Number(month.slice(5)) >= 4 ? month.slice(0, 4) : Number(month.slice(0, 4)) - 1}-04-01`;
export const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

export function targetRows(
  people: Array<{ id: string; name: string; annual: number | null; team: boolean }>,
  month: ReadonlyMap<string, { premium: number; policies: number }>,
  year: ReadonlyMap<string, { premium: number; policies: number }>,
): TargetRow[] {
  return people
    .map((p) => {
      const m = month.get(p.id), y = year.get(p.id), annual = p.annual && p.annual > 0 ? p.annual : null;
      const monthTarget = annual ? Math.round(annual / 12) : null, monthDone = m?.premium ?? 0, yearDone = y?.premium ?? 0;
      return { show: p.team || !!annual || yearDone > 0, id: p.id, name: p.name, monthTarget, monthDone, monthPct: pct(monthDone, monthTarget), policies: m?.policies ?? 0, yearTarget: annual, yearDone, yearPct: pct(yearDone, annual) };
    })
    .filter((r) => r.show)
    .map(({ show: _show, ...r }) => r)
    .sort((a, b) => b.yearDone - a.yearDone || a.name.localeCompare(b.name));
}

/** Adds whoever booked business but is not on the list (someone who has left, or no one named), so the rows add up to the Business report. */
export function withBookers<P extends { id: string; name: string }>(people: P[], booked: ReadonlyMap<string, { name: string }>, blank: (id: string, name: string) => P): P[] {
  const known = new Set(people.map((p) => p.id));
  return [...people, ...[...booked].filter(([id]) => !known.has(id)).map(([id, b]) => blank(id, b.name))];
}

export async function loadInsuranceTargets(tx: any, s: SessionUser, month: string): Promise<TargetRow[]> {
  const everyone = registerSeesAll(s);
  const booked = async (from: string, to: string) => {
    const { groups } = await runInsuranceReport(tx, s, readInsQuery("business", { by: "owner", period: "custom", from, to })!);
    return new Map(groups.map((g) => [g.value, { name: g.label, premium: Number(g.premium ?? 0), policies: Number(g.policies ?? 0) }]));
  };
  const people = (await tx.execute(sql`
    SELECT u.id, u.name, 'insurance_team' = ANY(u.roles) AS team, k.annual_target::numeric AS annual
      FROM users u LEFT JOIN kra_targets k ON k.tenant_id = u.tenant_id AND k.user_id = u.id AND k.fiscal_year = ${fyLabelOf(`${month}-01`)} AND k.metric_key = 'insurance_business'
     WHERE u.tenant_id = ${s.tenantId}::uuid AND u.status IN ('active', 'invited') ${everyone ? sql`` : sql`AND u.id = ${s.userId}::uuid`}`)).rows as Array<{ id: string; name: string; team: boolean; annual: string | null }>;
  const inMonth = await booked(`${month}-01`, lastDay(month));
  const inYear = await booked(fyStartOfMonth(month), lastDay(month));
  const team = people.map((p) => ({ ...p, annual: p.annual == null ? null : Number(p.annual) }));
  return targetRows(everyone ? withBookers(team, inYear, (id, name) => ({ id, name, team: false, annual: null })) : team, inMonth, inYear);
}
