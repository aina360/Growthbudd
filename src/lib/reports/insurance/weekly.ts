/**
 * The Weekly Meeting sheets, as the WCA CRM has them: for Personal and for
 * Commercial Lines, premium booked against target per product, new and
 * renewal; and the claims still open or closed in the week.
 *
 * Business is counted exactly as the Business report counts it (specs.ts), so
 * the two cannot disagree. A target is set for a week and holds until a later
 * one. A renewal row without a target uses the premium falling due.
 */

import { sql } from "drizzle-orm";
import type { SessionUser } from "@/lib/auth/session";
import { groupSql, inList, installmentSql, natureSql, CLAIM_OPEN, CLAIM_STATUS_LABEL, policyTypeLabel, PRODUCT_GROUPS, STATUS_LOST, type Line } from "@/lib/insurance/book";
import { LIST_LIMIT } from "@/lib/reports/access";
import { accessSql } from "./engine";
import { INSURANCE_REPORTS } from "./specs";

/* ───────────── weeks (pure) ───────────── */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const isDay = (v: unknown): v is string => typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** What the address asks for; without it, the week just gone, which is what the meeting looks at. A year at most. */
export function weeklyRange(sp: { from?: unknown; to?: unknown }, today: string): { from: string; to: string } {
  const from = isDay(sp.from) ? sp.from : addDays(mondayOf(today), -7);
  const to = isDay(sp.to) && sp.to >= from ? sp.to : addDays(from, 6);
  return { from, to: to > addDays(from, 366) ? addDays(from, 366) : to };
}

/** The weeks a range touches: each Monday, and how many of its days fall inside. */
export function weeksIn(from: string, to: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) out.set(mondayOf(d), (out.get(mondayOf(d)) ?? 0) + 1);
  return out;
}

/* ───────────── the business sheet (pure) ───────────── */

export type WeekTarget = { weekStart: string; rowKey: string; target: number | null };
export type Booked = { group: string; nature: string; premium: number; policies: number };
export type Due = { group: string; week: string; premium: number };
export type SheetRow = { key: string; label: string; group: string; nature: "new" | "renewal" | "stop" | "net"; target: number; due: boolean; actual: number; policies: number; gap: number };
type Totals = { target: number; actual: number; policies: number; gap: number };
export type Sheet = { rows: SheetRow[]; totals: Record<"new" | "renewal" | "all", Totals> };

const SISO = "siso";
/** The product rows of a line. SISO is a kind of ULIP, with rows of its own where the firm sells it. */
export function weeklyGroups(line: Line, siso: boolean): Array<{ key: string; label: string }> {
  const groups = PRODUCT_GROUPS.filter((g) => g.line === line).map(({ key, label }) => ({ key: key as string, label: label as string }));
  return line === "personal" && siso ? [...groups, { key: SISO, label: "SISO" }] : groups;
}
/** Every row a target can be set on. */
export const targetKeys = (): Set<string> => new Set([
  ...PRODUCT_GROUPS.flatMap((g) => [`${g.key}_new`, `${g.key}_renewal`]), "siso_new", "siso_renewal", "siso_stop", "siso_net",
]);

/**
 * A row's target over the weeks. Each week counts for the share of its days in
 * the range, so two weeks of 1,00,000 make 2,00,000 and one day of it 14,286.
 */
export function targetOver(weeks: ReadonlyMap<string, number>, targets: readonly WeekTarget[], key: string, dueIn?: (week: string) => number): { target: number; set: boolean; due: boolean } {
  const mine = targets.filter((t) => t.rowKey === key).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  let target = 0, set = false, due = false;
  for (const [week, days] of weeks) {
    const holds = mine.filter((t) => t.weekStart <= week).at(-1)?.target ?? null;
    if (holds !== null) { target += (holds * days) / 7; set = true; }
    else if (dueIn) { target += dueIn(week); due = true; }
  }
  return { target: Math.round(target), set, due };
}

export function buildSheet(line: Line, d: { siso: boolean; weeks: ReadonlyMap<string, number>; booked: readonly Booked[]; due: readonly Due[]; stopped: { premium: number; policies: number }; targets: readonly WeekTarget[] }): Sheet {
  const rows: SheetRow[] = [];
  const add = (r: Omit<SheetRow, "gap">, gap = r.actual - r.target) => { rows.push({ ...r, gap }); return rows[rows.length - 1]; };
  for (const g of weeklyGroups(line, d.siso)) {
    for (const nature of ["new", "renewal"] as const) {
      const key = `${g.key}_${nature}`, b = d.booked.find((x) => x.group === g.key && x.nature === nature);
      const t = targetOver(d.weeks, d.targets, key, nature === "renewal"
        ? (week) => d.due.filter((x) => x.group === g.key && x.week === week).reduce((n, x) => n + x.premium, 0) : undefined);
      add({ key, label: `${g.label} ${nature === "new" ? "New" : "Renewal"}`, group: g.key, nature, target: t.target, due: t.due && t.target > 0, actual: b?.premium ?? 0, policies: b?.policies ?? 0 });
    }
  }
  const sum = (pick: (r: SheetRow) => boolean): Totals => rows.filter(pick).reduce(
    (t, r) => ({ target: t.target + r.target, actual: t.actual + r.actual, policies: t.policies + r.policies, gap: t.gap + r.gap }), { target: 0, actual: 0, policies: 0, gap: 0 });
  const totals = { new: sum((r) => r.nature === "new"), renewal: sum((r) => r.nature === "renewal"), all: sum(() => true) };
  if (line === "personal" && d.siso) {
    // Stops and net are read beside the totals, never added into them. Fewer stops than allowed is good.
    const fresh = rows.find((r) => r.key === "siso_new")!, stop = targetOver(d.weeks, d.targets, "siso_stop").target, net = targetOver(d.weeks, d.targets, "siso_net");
    add({ key: "siso_stop", label: "SISO Stopped", group: SISO, nature: "stop", target: stop, due: false, actual: d.stopped.premium, policies: d.stopped.policies }, stop - d.stopped.premium);
    add({ key: "siso_net", label: "SISO Net", group: SISO, nature: "net", target: net.set ? net.target : fresh.target - stop, due: false, actual: fresh.actual - d.stopped.premium, policies: fresh.policies - d.stopped.policies });
  }
  return { rows, totals };
}

/* ───────────── claims (pure) ───────────── */

export const CLAIM_GROUPS = [
  { key: "court", label: "Consumer court" },
  { key: "process", label: "In process" },
  { key: "pending", label: "File pending" },
  { key: "settled", label: "Settled" },
  { key: "withdrawn", label: "Withdrawn" },
  { key: "rejected", label: "Rejected" },
] as const;
export type ClaimGroup = (typeof CLAIM_GROUPS)[number]["key"];

/** The meeting's word for a claim status. `note` is the claim's own "recent status", where a court case is written. */
export function claimGroup(status: string, note?: string | null): ClaimGroup {
  if (status.startsWith("settled")) return "settled";
  if (status === "withdrawn" || status === "rejected") return status;
  if (/court|under defen[cs]e/i.test(note ?? "")) return "court";
  return ["empty", "claim_intimated", "file_awaited", "add_info_awaited"].includes(status) ? "pending" : "process";
}

const COMMERCIAL_WORDS = /marine|motor|vehicle|\bcar\b|wheeler|fire|property|burglary|home|workm[ae]n|\bwc\b|employee.?s? compensation|group|\bghi\b|\bgpa\b|engineering|liability|machinery/i;
/** The line of a claim: its policy's, else what the claim says it was for. */
export const claimLine = (policyLine: string | null, words: string | null): Line =>
  policyLine === "personal" || policyLine === "commercial" ? policyLine : COMMERCIAL_WORDS.test(words ?? "") ? "commercial" : "personal";

export type WeeklyClaim = {
  id: string; no: string; client: string; type: string; insurer: string | null; claimed: number; settled: number; group: ClaimGroup; status: string; on: string | null;
};

/* ───────────── loading ───────────── */

const IS_SISO = sql`(p.policy_type = 'ulip' AND (lower(btrim(COALESCE(p.details->>'product', ''))) = 'siso' OR p.plan_name ILIKE 'siso%'))`;
const ROW = sql`CASE WHEN ${IS_SISO} THEN ${SISO} ELSE ${groupSql("p")} END`;
const PREMIUM = sql`COALESCE(SUM(${installmentSql("p")}), 0)`;
type Row = Record<string, unknown>;
const isoText = (key: string) => sql`CASE WHEN c.details->>${sql.raw(`'${key}'`)} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(c.details->>${sql.raw(`'${key}'`)}, 10)::date END`;

export async function loadWeekTargets(tx: any, tenantId: string, upTo: string): Promise<WeekTarget[]> {
  const rows = (await tx.execute(sql`
    SELECT to_char(week_start, 'YYYY-MM-DD') AS week, row_key, target FROM insurance_week_targets
     WHERE tenant_id = ${tenantId}::uuid AND week_start <= ${upTo}::date ORDER BY week_start`)).rows as Row[];
  return rows.map((r) => ({ weekStart: String(r.week), rowKey: String(r.row_key), target: r.target == null ? null : Number(r.target) }));
}

export async function loadWeeklyBusiness(tx: any, s: SessionUser, line: Line, from: string, to: string): Promise<Sheet> {
  const biz = INSURANCE_REPORTS.business, ren = INSURANCE_REPORTS.renewals, weeks = weeksIn(from, to);
  const mine = await accessSql(tx, s, biz);
  const booked = (await tx.execute(sql`
    SELECT ${ROW} AS grp, ${natureSql("p")} AS nature, COUNT(*)::int AS policies, ${PREMIUM} AS premium FROM ${biz.from}
     WHERE (${biz.where}) AND (${mine}) AND ${biz.line!} = ${line} AND ${biz.date} BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2`)).rows as Row[];
  const due = (await tx.execute(sql`
    SELECT ${ROW} AS grp, to_char(date_trunc('week', p.due), 'YYYY-MM-DD') AS week, ${PREMIUM} AS premium FROM ${ren.from}
     WHERE (${mine}) AND ${ren.line!} = ${line} AND p.due BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2`)).rows as Row[];
  const [stop] = (await tx.execute(sql`
    SELECT COUNT(*)::int AS policies, ${PREMIUM} AS premium,
           EXISTS (SELECT 1 FROM insurance_policies p WHERE p.tenant_id = ${s.tenantId}::uuid AND ${IS_SISO}) AS sells
      FROM ${biz.from}
     WHERE (${mine}) AND ${IS_SISO} AND p.status IN (${inList(STATUS_LOST)})
       AND COALESCE(p.next_premium_due_date, p.maturity_date) BETWEEN ${from}::date AND ${to}::date`)).rows as Row[];
  return buildSheet(line, {
    siso: stop.sells === true, weeks, targets: await loadWeekTargets(tx, s.tenantId, [...weeks.keys()].at(-1)!),
    booked: booked.map((r) => ({ group: String(r.grp), nature: String(r.nature), policies: Number(r.policies), premium: Number(r.premium) })),
    due: due.map((r) => ({ group: String(r.grp), week: String(r.week), premium: Number(r.premium) })),
    stopped: { premium: Number(stop.premium), policies: Number(stop.policies) },
  });
}

/** Every open claim, and the ones closed in the range. */
export async function loadWeeklyClaims(tx: any, s: SessionUser, line: Line, from: string, to: string): Promise<WeeklyClaim[]> {
  const spec = INSURANCE_REPORTS.claims, open = sql`c.claim_status IN (${inList(CLAIM_OPEN)})`;
  // A claim brought from the old CRM was last saved on the day it was imported, not the day it closed.
  const closed = sql`COALESCE(c.settlement_date, ${isoText("processDate")}, ${isoText("approvalDate")}, CASE WHEN c.details->>'wcaId' IS NULL THEN (c.updated_at AT TIME ZONE 'Asia/Kolkata')::date END)`;
  const rows = (await tx.execute(sql`
    SELECT c.id, COALESCE(NULLIF(c.details->>'claimNo', ''), NULLIF(c.details->>'intimationNo', ''), NULLIF(c.policy_number, ''), 'Open claim') AS no,
           COALESCE(i.name, c.proposer_name) AS client, p.policy_type, ${spec.line!} AS line, c.details->>'productName' AS product, c.policy_details AS words,
           COALESCE(NULLIF(c.insurer, ''), p.insurer) AS insurer, c.claimed_amount AS claimed, c.settled_amount AS settled,
           c.claim_status AS status, c.details->>'recentStatus' AS note,
           to_char(CASE WHEN ${open} THEN COALESCE(${isoText("processDate")}, c.submission_date, c.intimation_date) ELSE ${closed} END, 'YYYY-MM-DD') AS on_day
      FROM ${spec.from}
     WHERE (${await accessSql(tx, s, spec)}) AND (${open} OR ${closed} BETWEEN ${from}::date AND ${to}::date)
     ORDER BY on_day DESC NULLS LAST LIMIT ${LIST_LIMIT}`)).rows as Row[];
  const order = CLAIM_GROUPS.map((g) => g.key as string);
  return rows
    .filter((r) => claimLine(r.line as string | null, `${r.product ?? ""} ${r.words ?? ""}`) === line)
    .map((r) => ({
      id: String(r.id), no: String(r.no), client: String(r.client ?? ""), type: r.policy_type ? policyTypeLabel(String(r.policy_type)) : String(r.product || "Not recorded"),
      insurer: (r.insurer as string | null) ?? null, claimed: Number(r.claimed ?? 0), settled: Number(r.settled ?? 0),
      group: claimGroup(String(r.status), r.note as string | null), status: CLAIM_STATUS_LABEL[String(r.status)] ?? String(r.status), on: (r.on_day as string | null) ?? null,
    }))
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || String(b.on ?? "").localeCompare(String(a.on ?? "")));
}
