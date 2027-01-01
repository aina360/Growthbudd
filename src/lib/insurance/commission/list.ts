/**
 * Reading commissions: the list with its tiles, the report, the policy page's
 * section and the pickers. The Excel export uses the same conditions, so a file
 * holds the rows on the screen. Who sees which rows: service.ts.
 */

import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { dateRangeCond } from "@/lib/filters/date-range";
import { LINE_LABEL, lineSql, ownerSql, POLICY_TYPE_LABEL } from "../book";
import { parseLine, policyLineSql } from "../line-filter";
import { insuranceClientScopeSql, registerSeesAll } from "../register-access";
import { parseSegment } from "../segment";
import { segmentTypeSql } from "../segment-sql";
import { associateOf, KIND_LABEL, KINDS, notWithUs, premiumOf, STATUS_LABEL, STATUSES, type Kind, type Status } from "./core";
import { COMMISSION_FROM, commissionScopeSql } from "./service";

export type CommissionParams = Record<string, string | undefined>;
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/** What actually came in or went out; what was expected until it has. */
export const RECEIVED = sql`COALESCE(c.received_amount, c.amount)`;
export const INSURER = sql`COALESCE(NULLIF(btrim(p.insurer), ''), NULLIF(btrim(c.insurer), ''))`;
export const POLICY_NO = sql`COALESCE(NULLIF(btrim(p.policy_number), ''), c.policy_number)`;
const OVERDUE = (today: string) => sql`(c.status = 'pending' AND c.due_on < ${today}::date)`;

export const parseKind = (v: unknown): Kind | null => KINDS.find((k) => k === v) ?? null;
export const parseStatus = (v: unknown): Status | "overdue" | null => (v === "overdue" ? "overdue" : STATUSES.find((s) => s === v) ?? null);

/** Every filter but type and status, which are what the tiles themselves choose. */
function shared(sp: CommissionParams): SQL[] {
  const conds: SQL[] = [segmentTypeSql(sql`p.policy_type`, parseSegment(sp.segment)), policyLineSql(sql`p.policy_type`, parseLine(sp.line))];
  const q = (sp.q ?? "").trim().slice(0, 80);
  if (q) {
    conds.push(sql`(i.name ILIKE ${like(q)} OR p.policy_number ILIKE ${like(q)} OR c.policy_number ILIKE ${like(q)} OR ${INSURER} ILIKE ${like(q)}
      OR c.party ILIKE ${like(q)} OR c.reference ILIKE ${like(q)} OR c.statement_ref ILIKE ${like(q)})`);
  }
  const insurer = (sp.insurer ?? "").trim().slice(0, 160);
  if (insurer) conds.push(sql`lower(${INSURER}) = ${insurer.toLowerCase()}`);
  for (const [key, column] of [["due", "c.due_on"], ["entry", "c.entry_date"], ["settled", "c.settled_on"]] as const) {
    const range = dateRangeCond(sp, key, column);
    if (range) conds.push(range);
  }
  return conds;
}

function chosen(sp: CommissionParams): SQL[] {
  const kind = parseKind(sp.kind), status = parseStatus(sp.status);
  return [
    ...(kind ? [sql`c.kind = ${kind}`] : []),
    ...(status ? [status === "overdue" ? OVERDUE(istToday()) : sql`c.status = ${status}`] : []),
  ];
}

/** The rows of this screen, for this person. */
export async function commissionWhere(tx: Tx, session: SessionUser, sp: CommissionParams): Promise<SQL> {
  return sql.join([await commissionScopeSql(tx, session), ...shared(sp), ...chosen(sp)], sql` AND `);
}

const ROW = sql`c.id, c.kind, c.status, c.policy_id AS "policyId", ${POLICY_NO} AS "policyNumber", ${INSURER} AS insurer, c.party,
  c.base_premium::float8 AS "basePremium", c.rate::float8 AS rate, c.amount::float8 AS amount, c.received_amount::float8 AS "receivedAmount",
  c.gst_amount::float8 AS "gstAmount", c.tds_amount::float8 AS "tdsAmount", c.entry_date::text AS "entryDate", c.due_on::text AS "dueOn",
  c.settled_on::text AS "settledOn", c.reference, c.statement_ref AS "statementRef", c.commission_for AS "commissionFor",
  c.period_label AS "periodLabel", c.remarks, c.is_clawback AS "isClawback", i.id AS "investorId", i.name AS holder, p.policy_type AS "policyType"`;

export type CommissionRow = {
  id: string; kind: Kind; status: Status; policyId: string | null; policyNumber: string | null; insurer: string | null; party: string | null;
  basePremium: number; rate: number; amount: number; receivedAmount: number | null; gstAmount: number; tdsAmount: number;
  entryDate: string; dueOn: string | null; settledOn: string | null; reference: string | null; statementRef: string | null;
  commissionFor: string | null; periodLabel: string | null; remarks: string | null; isClawback: boolean;
  investorId: string | null; holder: string | null; policyType: string | null;
};

export type CommissionTotals = { payinDue: number; payinReceived: number; payoutDue: number; payoutPaid: number; difference: number; overdue: number };

export const COMMISSION_ORDER = sql`(c.status = 'pending') DESC, c.due_on NULLS LAST, c.entry_date DESC, c.created_at DESC, c.id`;

export async function loadCommissions(tx: Tx, session: SessionUser, sp: CommissionParams, page: number, size: number) {
  const scope = await commissionScopeSql(tx, session);
  const base = sql.join([scope, ...shared(sp)], sql` AND `);
  const where = sql.join([base, ...chosen(sp)], sql` AND `);
  const totals = (await tx.execute(sql`
    SELECT COALESCE(SUM(c.amount) FILTER (WHERE c.kind = 'payin' AND c.status = 'pending'), 0)::float8 AS "payinDue",
           COALESCE(SUM(${RECEIVED}) FILTER (WHERE c.status = 'received'), 0)::float8 AS "payinReceived",
           COALESCE(SUM(c.amount) FILTER (WHERE c.kind = 'payout' AND c.status = 'pending'), 0)::float8 AS "payoutDue",
           COALESCE(SUM(${RECEIVED}) FILTER (WHERE c.status = 'paid'), 0)::float8 AS "payoutPaid",
           COALESCE(SUM(${RECEIVED} - c.amount) FILTER (WHERE c.status = 'received'), 0)::float8 AS difference,
           (COUNT(*) FILTER (WHERE ${OVERDUE(istToday())}))::int AS overdue
      FROM ${COMMISSION_FROM} WHERE ${base}
  `)).rows[0] as CommissionTotals;
  const sum = (await tx.execute(sql`
    SELECT COUNT(*)::int AS n,
           COALESCE(SUM(c.amount) FILTER (WHERE c.kind = 'payin' AND c.status <> 'cancelled'), 0)::float8 AS payin,
           COALESCE(SUM(c.amount) FILTER (WHERE c.kind = 'payout' AND c.status <> 'cancelled'), 0)::float8 AS payout
      FROM ${COMMISSION_FROM} WHERE ${where}
  `)).rows[0] as { n: number; payin: number; payout: number };
  const rows = (await tx.execute(sql`
    SELECT ${ROW} FROM ${COMMISSION_FROM} WHERE ${where} ORDER BY ${COMMISSION_ORDER} LIMIT ${size} OFFSET ${(page - 1) * size}
  `)).rows as CommissionRow[];
  return { totals, sum, rows };
}

/** The insurers in this person's commissions, for the filter. */
export async function commissionInsurers(tx: Tx, session: SessionUser): Promise<string[]> {
  const rows = (await tx.execute(sql`
    SELECT MIN(${INSURER}) AS name FROM ${COMMISSION_FROM} WHERE ${await commissionScopeSql(tx, session)} AND ${INSURER} IS NOT NULL
     GROUP BY lower(${INSURER}) ORDER BY 1 LIMIT 300
  `)).rows as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

export async function policyCommissions(tx: Tx, session: SessionUser, policyId: string): Promise<CommissionRow[]> {
  return (await tx.execute(sql`
    SELECT ${ROW} FROM ${COMMISSION_FROM} WHERE ${await commissionScopeSql(tx, session)} AND c.policy_id = ${policyId}::uuid
     ORDER BY c.entry_date DESC, c.created_at DESC
  `)).rows as CommissionRow[];
}

/* ───────────────────────────── report ───────────────────────────── */

export const REPORT_BY = {
  insurer: "Insurer", kind: "Payin / Payout", party: "From / To", status: "Status", product: "Product", line: "Line", user: "Policy owner", month: "Month",
} as const;
export type ReportBy = keyof typeof REPORT_BY;
export const parseReportBy = (v: unknown): ReportBy => (typeof v === "string" && Object.hasOwn(REPORT_BY, v) ? (v as ReportBy) : "insurer");

export type ReportRow = {
  key: string; label: string; entries: number; payin: number; payinReceived: number; payinOutstanding: number;
  payout: number; payoutPaid: number; net: number; overdue: number;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function groupLabel(by: ReportBy, key: string | null): string {
  if (!key) return by === "user" ? "No owner" : "Not recorded";
  if (by === "kind") return KIND_LABEL[key as Kind] ?? key;
  if (by === "status") return STATUS_LABEL[key as Status] ?? key;
  if (by === "product") return POLICY_TYPE_LABEL[key] ?? key;
  if (by === "line") return LINE_LABEL[key] ?? key;
  if (by === "month") return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  return key;
}

/** Commission grouped one way, under the screen's own filters. Cancelled entries are counted, never summed. */
export async function commissionReport(tx: Tx, session: SessionUser, sp: CommissionParams, by: ReportBy): Promise<ReportRow[]> {
  const key: Record<ReportBy, SQL> = {
    insurer: INSURER, kind: sql`c.kind`, party: sql`NULLIF(btrim(c.party), '')`, status: sql`c.status`, product: sql`p.policy_type`,
    line: sql`CASE WHEN p.id IS NOT NULL THEN ${lineSql("p")} END`, user: sql`(SELECT ou.name FROM users ou WHERE ou.id = ${ownerSql("p", "i", "su")})`, month: sql`to_char(c.entry_date, 'YYYY-MM')`,
  };
  const rows = (await tx.execute(sql`
    SELECT x.key, COUNT(*)::int AS entries,
           COALESCE(SUM(x.amount) FILTER (WHERE x.kind = 'payin' AND x.status <> 'cancelled'), 0)::float8 AS payin,
           COALESCE(SUM(x.received) FILTER (WHERE x.status = 'received'), 0)::float8 AS "payinReceived",
           COALESCE(SUM(x.amount) FILTER (WHERE x.kind = 'payin' AND x.status = 'pending'), 0)::float8 AS "payinOutstanding",
           COALESCE(SUM(x.amount) FILTER (WHERE x.kind = 'payout' AND x.status <> 'cancelled'), 0)::float8 AS payout,
           COALESCE(SUM(x.received) FILTER (WHERE x.status = 'paid'), 0)::float8 AS "payoutPaid",
           (COUNT(*) FILTER (WHERE x.overdue))::int AS overdue
      FROM (SELECT ${key[by]} AS key, c.kind, c.status, c.amount, ${RECEIVED} AS received, ${OVERDUE(istToday())} AS overdue
              FROM ${COMMISSION_FROM} WHERE ${await commissionWhere(tx, session, sp)}) x
     GROUP BY x.key ORDER BY ${by === "month" ? sql`x.key DESC` : sql`payin DESC, payout DESC, x.key`} LIMIT 500
  `)).rows as Array<Omit<ReportRow, "label" | "net" | "key"> & { key: string | null }>;
  return rows.map((r) => ({ ...r, key: r.key ?? "", label: groupLabel(by, r.key), net: Math.round((r.payin - r.payout) * 100) / 100 }));
}

/* ───────────────────────────── pickers ───────────────────────────── */

export type PolicyChoice = {
  id: string; policyNumber: string | null; insurer: string; holder: string | null; product: string; associate: string | null;
  netPremium: number; odPremium: number; premiumAssumed: boolean; notWithUs: boolean;
};

type ChoiceRow = {
  id: string; policy_number: string | null; insurer: string; plan_name: string; policy_type: string; annual_premium: string | null;
  premium_frequency: string | null; details: Record<string, unknown> | null; holder: string | null;
};

const asChoice = (r: ChoiceRow): PolicyChoice => {
  const row = { policyType: r.policy_type, insurer: r.insurer, planName: r.plan_name, annualPremium: r.annual_premium, premiumFrequency: r.premium_frequency, details: r.details };
  const premium = premiumOf(row);
  return {
    id: r.id, policyNumber: r.policy_number, insurer: r.insurer, holder: r.holder, product: POLICY_TYPE_LABEL[r.policy_type] ?? r.policy_type,
    associate: associateOf(row), netPremium: premium.net, odPremium: premium.od, premiumAssumed: premium.assumed, notWithUs: notWithUs(row),
  };
};

/** The policies this person sees that match what was typed, newest first; or the one with this id. */
export async function searchPolicies(tx: Tx, session: SessionUser, by: { q: string } | { id: string }): Promise<PolicyChoice[]> {
  const own = registerSeesAll(session) ? sql`TRUE` : sql`(p.sold_by_user_id = ${session.userId}::uuid OR i.rm_id = ${session.userId}::uuid)`;
  const match = "id" in by ? sql`p.id = ${by.id}::uuid`
    : sql`(p.policy_number ILIKE ${like(by.q)} OR i.name ILIKE ${like(by.q)} OR p.insurer ILIKE ${like(by.q)} OR p.plan_name ILIKE ${like(by.q)})`;
  const rows = (await tx.execute(sql`
    SELECT p.id, p.policy_number, p.insurer, p.plan_name, p.policy_type, p.annual_premium, p.premium_frequency, p.details, i.name AS holder
      FROM insurance_policies p LEFT JOIN investors i ON i.id = p.investor_id
     WHERE p.tenant_id = ${session.tenantId}::uuid AND ${own} AND ${await insuranceClientScopeSql(tx, session, sql`p.investor_id`, sql`p.policy_type`)} AND ${match}
     ORDER BY p.created_at DESC, p.id LIMIT 20
  `)).rows as ChoiceRow[];
  return rows.map(asChoice);
}

/** Names already used, offered while typing: associates / agencies, and the products a rate can be for. */
export async function loadNames(tx: Tx, tenantId: string): Promise<{ associates: string[]; products: string[] }> {
  const rows = (await tx.execute(sql`
    SELECT 'a' AS k, MIN(v) AS v FROM (
      SELECT btrim(details->>'associate') AS v FROM insurance_policies WHERE tenant_id = ${tenantId}::uuid
      UNION ALL SELECT btrim(party) FROM insurance_commission_rates WHERE tenant_id = ${tenantId}::uuid AND kind = 'payout'
      UNION ALL SELECT btrim(party) FROM insurance_commissions WHERE tenant_id = ${tenantId}::uuid AND kind = 'payout') n
     WHERE v <> '' GROUP BY lower(v)
    UNION ALL
    SELECT 'p', MIN(btrim(details->>'product')) FROM insurance_policies
     WHERE tenant_id = ${tenantId}::uuid AND btrim(COALESCE(details->>'product', '')) <> '' GROUP BY lower(btrim(details->>'product'))
     LIMIT 1000
  `)).rows as Array<{ k: string; v: string }>;
  const of = (k: string) => rows.filter((r) => r.k === k).map((r) => r.v);
  const types = Object.values(POLICY_TYPE_LABEL);
  const known = new Set(types.map((t) => t.toLowerCase()));
  return { associates: of("a").sort((a, b) => a.localeCompare(b)), products: [...types, ...of("p").filter((v) => !known.has(v.toLowerCase())).sort((a, b) => a.localeCompare(b))] };
}
