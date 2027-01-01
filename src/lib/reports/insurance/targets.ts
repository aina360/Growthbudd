/**
 * Insurance targets against premium and policies booked, per person, for a
 * month. A month may have its own premium and policy target
 * (insurance_person_targets); without one, the premium target is a twelfth of
 * the yearly "Insurance business" figure from Settings → Targets & quota
 * (kra_targets). Bookings are counted as the Business report counts them.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { insurancePersonTargets, users } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { fyLabelOf } from "@/lib/dashboard/insurance/window";
import { readInsQuery, runInsuranceReport } from "./engine";
import { registerSeesAll } from "@/lib/insurance/register-access";
import { staffLine } from "@/lib/insurance/staff-line";

export type TargetRow = {
  id: string; name: string;
  monthTarget: number | null; monthDone: number; monthPct: number | null;
  policyTarget: number | null; policies: number; policyPct: number | null;
  yearTarget: number | null; yearDone: number; yearPct: number | null;
};
const pct = (done: number, target: number | null) => (target ? Math.round((done / target) * 100) : null);

/** What was set for one month; null where nothing was. */
export type MonthTarget = { premium: number | null; policies: number | null };

export async function loadMonthTargets(tx: any, tenantId: string, month: string): Promise<Map<string, MonthTarget>> {
  const rows = (await tx.execute(sql`SELECT user_id, premium, policies FROM insurance_person_targets WHERE tenant_id = ${tenantId}::uuid AND month = ${`${month}-01`}::date`)).rows as Array<{ user_id: string; premium: string | null; policies: number | null }>;
  return new Map(rows.map((r) => [r.user_id, { premium: r.premium == null ? null : Number(r.premium), policies: r.policies }]));
}

/** Saves a month's targets for these people of the firm; a row with neither figure goes back to the yearly target. Returns who was saved. */
export async function saveMonthTargets(tx: any, tenantId: string, month: string, rows: Array<{ userId: string } & MonthTarget>): Promise<string[]> {
  const ids = rows.map((r) => r.userId);
  if (!ids.length) return [];
  const known = new Set(((await tx.select({ id: users.id }).from(users).where(and(eq(users.tenantId, tenantId), inArray(users.id, ids)))) as Array<{ id: string }>).map((u) => u.id));
  const saved: string[] = [], day = `${month}-01`, t = insurancePersonTargets;
  for (const r of rows) {
    if (!known.has(r.userId)) continue;
    saved.push(r.userId);
    if (r.premium === null && r.policies === null) {
      await tx.delete(t).where(and(eq(t.tenantId, tenantId), eq(t.userId, r.userId), eq(t.month, day)));
      continue;
    }
    const set = { premium: r.premium === null ? null : String(r.premium), policies: r.policies };
    await tx.insert(t).values({ tenantId, userId: r.userId, month: day, ...set }).onConflictDoUpdate({ target: [t.tenantId, t.userId, t.month], set: { ...set, updatedAt: new Date() } });
  }
  return saved;
}

/** 1 April of the financial year the month falls in. */
export const fyStartOfMonth = (month: string) => `${Number(month.slice(5)) >= 4 ? month.slice(0, 4) : Number(month.slice(0, 4)) - 1}-04-01`;
export const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

export function targetRows(
  people: Array<{ id: string; name: string; annual: number | null; team: boolean }>,
  month: ReadonlyMap<string, { premium: number; policies: number }>,
  year: ReadonlyMap<string, { premium: number; policies: number }>,
  set: ReadonlyMap<string, MonthTarget> = new Map(),
): TargetRow[] {
  return people
    .map((p) => {
      const m = month.get(p.id), y = year.get(p.id), own = set.get(p.id), annual = p.annual && p.annual > 0 ? p.annual : null;
      const monthTarget = own?.premium ?? (annual ? Math.round(annual / 12) : null), policyTarget = own?.policies ?? null;
      const monthDone = m?.premium ?? 0, policies = m?.policies ?? 0, yearDone = y?.premium ?? 0;
      return { show: p.team || !!annual || !!own || yearDone > 0, id: p.id, name: p.name, monthTarget, monthDone, monthPct: pct(monthDone, monthTarget), policyTarget, policies, policyPct: pct(policies, policyTarget), yearTarget: annual, yearDone, yearPct: pct(yearDone, annual) };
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

/** Someone on one line counts only that line's bookings, which would leave a colleague's target short. */
export const seesEveryonesTargets = (s: SessionUser): boolean => registerSeesAll(s) && !staffLine(s);

/** Everyone this person may see: only themselves unless they see the whole register, both lines of it. `only` asks for one of them. */
export async function loadInsuranceTargets(tx: any, s: SessionUser, month: string, only?: string): Promise<TargetRow[]> {
  const seesAll = seesEveryonesTargets(s), one = seesAll ? only : s.userId, everyone = !one;
  if (only && one !== only) return [];
  const booked = async (from: string, to: string) => {
    const { groups } = await runInsuranceReport(tx, s, readInsQuery("business", { by: "owner", period: "custom", from, to, ...(only ? { rm: only } : {}) })!);
    return new Map(groups.map((g) => [g.value, { name: g.label, premium: Number(g.premium ?? 0), policies: Number(g.policies ?? 0) }]));
  };
  const people = (await tx.execute(sql`
    SELECT u.id, u.name, 'insurance_team' = ANY(u.roles) AS team, k.annual_target::numeric AS annual
      FROM users u LEFT JOIN kra_targets k ON k.tenant_id = u.tenant_id AND k.user_id = u.id AND k.fiscal_year = ${fyLabelOf(`${month}-01`)} AND k.metric_key = 'insurance_business'
     WHERE u.tenant_id = ${s.tenantId}::uuid AND u.status IN ('active', 'invited') ${everyone ? sql`` : sql`AND u.id = ${one}::uuid`}`)).rows as Array<{ id: string; name: string; team: boolean; annual: string | null }>;
  const inMonth = await booked(`${month}-01`, lastDay(month));
  const inYear = await booked(fyStartOfMonth(month), lastDay(month));
  const set = await loadMonthTargets(tx, s.tenantId, month);
  const team = people.map((p) => ({ ...p, annual: p.annual == null ? null : Number(p.annual) }));
  return targetRows(everyone ? withBookers(team, inYear, (id, name) => ({ id, name, team: false, annual: null })) : team, inMonth, inYear, set);
}
