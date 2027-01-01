/**
 * Runs one insurance report (specs.ts): the groups with their figures, the
 * totals, or the records behind one figure. Rows follow the same access rules
 * as the lists they come from; the filters only narrow them.
 */

import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { loadTenantLicense } from "@/lib/auth/license";
import { can } from "@/lib/auth/rbac";
import { claimClientScopeSql, insuranceClientScopeSql, registerSeesAll } from "@/lib/insurance/register-access";
import { dataWallApplies, insuranceClientSql, investorScopeSql } from "@/lib/investors/access";
import { insuranceLeadSql, leadScopeSql } from "@/lib/leads/access";
import { meetingScopeSql } from "@/lib/review-meetings/scope";
import { taskScopeSql } from "@/lib/tasks/scope";
import { LIST_LIMIT } from "@/lib/reports/access";
import { EXPORT_KEY, inReportAccess, loadReportAccess, type ReportAccess } from "./access";
import { INSURANCE_REPORTS, type InsuranceReport, type RecordKind } from "./specs";
import { COMPARE, type CompareKey, earlierPeriod, resolveInsPeriod, type InsPeriod } from "./period";
import { ownOpportunitySql, ownTypeSql } from "@/lib/insurance/staff-line";

type SP = Record<string, string | string[] | undefined>;
type Row = Record<string, unknown>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The group of rows whose field is blank, in the address. */
export const BLANK = "~";
export const BLANK_NAME = "Not recorded";

/** Whoever holds the insurance reports tick, or already reads the firm's reports. */
export function seesInsuranceReports(s: SessionUser): boolean {
  return (["reports.insurance", "reports.business", "reports.manage"] as const).some((c) => can(s.roles, c, s.permissions));
}
export const mayOpen = (s: SessionUser, r: InsuranceReport) => seesInsuranceReports(s) && (!r.cap || can(s.roles, r.cap, s.permissions));

/** The address a report opens at, for a firm with these switches; null when the firm does not have it. */
export function reportHref(key: string, r: InsuranceReport, flags: Record<string, unknown>): string | null {
  if (r.flag && flags[r.flag] !== true) return null;
  return r.elsewhere && flags[r.elsewhere.flag] === true ? r.elsewhere.href : `/dashboard/reports/insurance/${key}`;
}
/** What this person may open here: a report's address (null when not theirs), a report page, and whether they may download or print. */
export async function firmReports(s: SessionUser): Promise<{ hrefOf: (key: string, r: InsuranceReport) => string | null; opensPage: (key: string) => boolean; exports: boolean; access: ReportAccess }> {
  const flags = (await loadTenantLicense(s.tenantId, s.roles)).featureFlags ?? {};
  const access = await withTenant(s.tenantId, (tx) => loadReportAccess(tx, s.tenantId));
  const allowed = (key: string) => inReportAccess(s, access, key);
  return {
    hrefOf: (key, r) => (mayOpen(s, r) && allowed(key) ? reportHref(key, r, flags) : null),
    opensPage: (key) => seesInsuranceReports(s) && allowed(key),
    exports: allowed(EXPORT_KEY),
    access,
  };
}

export type InsQuery = {
  key: string; report: InsuranceReport; by: string; period: InsPeriod; ownerId: string | null; branchId: string | null; line: "personal" | "commercial" | null;
  /** A figure opened to its records: the group's value, and which figure. */
  is: string | null; only: string | null;
  compare: CompareKey | null;
};

/** The address → what to run. An unknown report is null; any other unknown value falls back. */
export function readInsQuery(key: string, sp: SP): InsQuery | null {
  const report = Object.hasOwn(INSURANCE_REPORTS, key) ? INSURANCE_REPORTS[key] : undefined;
  if (!report) return null;
  const by = one(sp.by), rm = one(sp.rm), branch = one(sp.branch), line = one(sp.line), only = one(sp.only), compare = one(sp.compare);
  return {
    key, report,
    by: by && Object.hasOwn(report.dims, by) ? by : report.defaultBy,
    period: resolveInsPeriod(one(sp.period), { from: one(sp.from), to: one(sp.to) }, report.period),
    ownerId: rm && UUID.test(rm) ? rm : null,
    branchId: branch && UUID.test(branch) ? branch : null,
    line: report.line && (line === "personal" || line === "commercial") ? line : null,
    is: one(sp.is),
    only: only && report.metrics.some((m) => m.key === only && m.only) ? only : null,
    compare: compare && Object.hasOwn(COMPARE, compare) ? (compare as CompareKey) : null,
  };
}

export async function accessSql(tx: any, s: SessionUser, r: InsuranceReport): Promise<SQL> {
  const tenant = sql`${s.tenantId}::uuid`, me = sql`${s.userId}::uuid`, all = registerSeesAll(s);
  switch (r.access) {
    case "policy": return sql`p.tenant_id = ${tenant} AND ${all ? sql`TRUE` : sql`(p.sold_by_user_id = ${me} OR i.rm_id = ${me})`} AND ${await insuranceClientScopeSql(tx, s, sql`p.investor_id`, sql`p.policy_type`)}`;
    case "lost": return sql`x.tenant_id = ${tenant} AND ${all ? sql`TRUE` : sql`(x.owner_id = ${me} OR i.rm_id = ${me})`} AND ${await insuranceClientScopeSql(tx, s, sql`x.investor_id`, sql`x.policy_type`)}`;
    case "claim": return sql`c.tenant_id = ${tenant} AND ${all || s.insuranceOwnBook ? sql`TRUE` : sql`(c.rm_id = ${me} OR i.rm_id = ${me})`} AND ${await claimClientScopeSql(tx, s, "c")}`;
    case "commission": return sql`ce.tenant_id = ${tenant} AND ${all ? sql`TRUE` : sql`ce.recorded_by_user_id = ${me}`} AND (ce.investor_id IS NULL OR ${await insuranceClientScopeSql(tx, s, sql`ce.investor_id`, null)}) AND ${ownTypeSql(s, sql`p.policy_type`)}`;
    case "opportunity": return sql`o.tenant_id = ${tenant} AND ${await investorScopeSql(tx, s, "i")} AND ${ownOpportunitySql(s, "o")}`;
    case "client": return sql`i.tenant_id = ${tenant} AND ${insuranceClientSql("i")} AND ${await investorScopeSql(tx, s, "i")}`;
    case "lead": return sql`l.tenant_id = ${tenant} AND ${insuranceLeadSql("l")} AND ${leadScopeSql(s, "l")}`;
    case "meeting": return sql`m.tenant_id = ${tenant} AND ${(await dataWallApplies(tx, s)) ? await meetingScopeSql(tx, s, "m") : sql`TRUE`}`;
    case "task": return sql`t.tenant_id = ${tenant} AND ${await taskScopeSql(tx, s, "t")}`;
    case "staff": return sql`ow.tenant_id = ${tenant}`;
  }
}

async function whereSql(tx: any, s: SessionUser, q: InsQuery): Promise<SQL> {
  const r = q.report, parts: SQL[] = [r.where, await accessSql(tx, s, r)];
  if (!q.period.unbounded) parts.push(sql`${r.date} BETWEEN ${q.period.from}::date AND ${q.period.to}::date`);
  if (q.ownerId) parts.push(sql`${r.owner} = ${q.ownerId}::uuid`);
  if (q.branchId && r.branch) parts.push(sql`${r.branch} = ${q.branchId}::uuid`);
  if (q.line && r.line) parts.push(sql`${r.line} = ${q.line}`);
  return sql.join(parts.map((p) => sql`(${p})`), sql` AND `);
}

const figures = (r: InsuranceReport) => sql.join(r.metrics.map((m) => sql`${m.value} AS ${sql.identifier(m.key)}`), sql`, `);
/** node-postgres hands numeric back as text. */
const numbers = (r: InsuranceReport, row: Row): Row => ({ ...row, ...Object.fromEntries(r.metrics.map((m) => [m.key, row[m.key] == null ? null : Number(row[m.key])])) });

export type InsGroup = Row & { value: string; label: string };

export async function runInsuranceReport(tx: any, s: SessionUser, q: InsQuery): Promise<{ groups: InsGroup[]; totals: Row }> {
  const r = q.report, dim = r.dims[q.by], where = await whereSql(tx, s, q);
  const rows = (await tx.execute(sql`
    SELECT ${dim.by} AS value, ${dim.name ?? sql`NULL::text`} AS name, ${figures(r)} FROM ${r.from} WHERE ${where}
     GROUP BY 1 ORDER BY ${dim.time ? sql`1 DESC NULLS LAST` : sql`${sql.identifier(r.sort)} DESC NULLS LAST, 1`} LIMIT ${LIST_LIMIT}`)).rows as Row[];
  const totals = (await tx.execute(sql`SELECT ${figures(r)} FROM ${r.from} WHERE ${where}`)).rows[0] as Row;
  return {
    totals: numbers(r, totals ?? {}),
    groups: rows.map((row) => {
      const v = row.value == null || row.value === "" ? null : String(row.value);
      return { ...numbers(r, row), value: v ?? BLANK, label: v === null ? BLANK_NAME : String(row.name ?? "") || (dim.words ? dim.words(v) : v) };
    }),
  };
}

/** The same figures over the earlier period asked for; null when there is none. */
export async function runEarlier(tx: any, s: SessionUser, q: InsQuery): Promise<{ label: string; totals: Row } | null> {
  const p = q.compare && earlierPeriod(q.period, q.compare);
  if (!p) return null;
  const where = await whereSql(tx, s, { ...q, period: { ...q.period, from: p.from, to: p.to } });
  return { label: p.label, totals: numbers(q.report, ((await tx.execute(sql`SELECT ${figures(q.report)} FROM ${q.report.from} WHERE ${where}`)).rows[0] as Row) ?? {}) };
}

/** The id a record link opens, per kind. */
const IDS: Record<InsuranceReport["access"], Partial<Record<RecordKind, SQL>>> = {
  policy: { client: sql`p.investor_id`, policy: sql`p.id` },
  commission: { client: sql`i.id`, policy: sql`p.id` },
  lost: { client: sql`x.investor_id`, policy: sql`x.policy_id` },
  claim: { client: sql`c.investor_id`, claim: sql`c.id` },
  opportunity: { client: sql`o.investor_id`, opportunity: sql`o.id` },
  client: { client: sql`i.id` },
  lead: { lead: sql`l.id` },
  meeting: { meeting: sql`m.id` },
  task: { task: sql`t.id` },
  staff: {},
};

/** The records behind one figure of one group (`only` null = the whole group). */
export async function runInsuranceRecords(tx: any, s: SessionUser, q: InsQuery): Promise<{ rows: Row[]; label: string }> {
  const r = q.report, dim = r.dims[q.by], metric = r.metrics.find((m) => m.key === q.only);
  const parts = [await whereSql(tx, s, q)];
  if (q.is === BLANK) parts.push(sql`(${dim.by}) IS NULL`);
  else if (q.is !== null) parts.push(sql`(${dim.by}) = ${q.is}`);
  if (metric?.only) parts.push(sql`(${metric.only})`);
  const ids = Object.entries(IDS[r.access]).map(([kind, id]) => sql`${id} AS ${sql.identifier(`__${kind}`)}`);
  const cols = [...r.records.map((f) => sql`${f.value} AS ${sql.identifier(f.key)}`), ...ids];
  const rows = (await tx.execute(sql`SELECT ${sql.join(cols, sql`, `)} FROM ${r.from} WHERE ${sql.join(parts, sql` AND `)} ORDER BY ${r.date} DESC NULLS LAST LIMIT ${LIST_LIMIT}`)).rows as Row[];
  let label = "";
  if (q.is !== null) {
    if (q.is === BLANK) label = BLANK_NAME;
    else if (dim.name) label = UUID.test(q.is) ? String(((await tx.execute(sql`SELECT name FROM users WHERE id = ${q.is}::uuid AND tenant_id = ${s.tenantId}::uuid`)).rows[0] as Row | undefined)?.name ?? "") : "";
    else label = dim.words ? dim.words(q.is) : q.is;
  }
  const worded = r.records.filter((f) => f.words);
  return { label, rows: rows.map((row) => ({ ...row, ...Object.fromEntries(worded.map((f) => [f.key, row[f.key] == null || row[f.key] === "" ? null : f.words!(String(row[f.key]))])) })) };
}
