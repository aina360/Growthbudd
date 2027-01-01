/**
 * The broker's report taken onto the Equity desk: brokerage client by client,
 * and the trading day's total. SERVER-ONLY.
 *
 * A day in the file replaces that day's client rows, so daily, weekly and
 * monthly files may overlap and the same file may come twice. The day's own
 * total is added when nobody entered one; one typed by hand changes only when
 * the person asks for it (`typed: "replace"`), because the two can differ.
 */

import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { periodOf, syncBrokerageMonth } from "./brokerage-days";
import { BROKER, type ReportRow } from "./iifl-report";

type Row = Record<string, any>;
const num = (v: unknown) => Number(v ?? 0) || 0;
const round = (n: number) => Math.round(n * 100) / 100;

export type TypedDays = "keep" | "replace";
export type PreviewDay = {
  date: string;
  brokerage: number;
  turnover: number;
  clients: number;
  /** The day's total typed by hand or come from Zoho; null when there is none. */
  typed: number | null;
  /** Entered more than once, so it is never changed from a report. */
  typedTwice: boolean;
  /** What an earlier report gave for the day. */
  reported: number | null;
};
export type Preview = {
  from: string;
  to: string;
  clients: number;
  brokerage: number;
  turnover: number;
  days: PreviewDay[];
  unlinked: { code: string; brokerage: number }[];
  /** Months whose total was typed without any day: they become the sum of their days. */
  typedMonths: { period: string; amount: number }[];
};

type Day = { date: string; brokerage: number; turnover: number; clients: number };

function daysOf(rows: ReportRow[]): Day[] {
  const by = new Map<string, Day & { codes: Set<string> }>();
  for (const r of rows) {
    const d = by.get(r.date) ?? { date: r.date, brokerage: 0, turnover: 0, clients: 0, codes: new Set<string>() };
    d.brokerage += r.brokerage; d.turnover += r.turnover; d.codes.add(r.code);
    by.set(r.date, d);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ date: d.date, brokerage: round(d.brokerage), turnover: round(d.turnover), clients: d.codes.size }));
}

/**
 * Whose a client code is: the client picked for it, else the DMAT account with
 * that DP ID / Client ID. Joins `o` to a row with broker and client_code.
 */
const ownerJoin = (b: string) => sql`
  LEFT JOIN LATERAL (
    SELECT d.investor_id, d.client_name, d.rm_id FROM equity_dmat_accounts d
     WHERE d.tenant_id = ${sql.raw(b)}.tenant_id AND upper(btrim(d.dmat_number)) = ${sql.raw(b)}.client_code
       AND (d.broker IS NULL OR btrim(d.broker) = '' OR upper(btrim(d.broker)) = upper(${sql.raw(b)}.broker))
     ORDER BY (d.investor_id IS NULL), d.opened_date DESC LIMIT 1
  ) acc ON true
  LEFT JOIN equity_client_codes cc ON cc.tenant_id = ${sql.raw(b)}.tenant_id AND cc.broker = ${sql.raw(b)}.broker AND cc.client_code = ${sql.raw(b)}.client_code
  LEFT JOIN investors i ON i.id = COALESCE(cc.investor_id, acc.investor_id) AND i.tenant_id = ${sql.raw(b)}.tenant_id AND i.deleted_at IS NULL`;

export async function previewReport(tx: Tx, tenantId: string, rows: ReportRow[]): Promise<Preview> {
  const days = daysOf(rows), dates = JSON.stringify(days.map((d) => d.date));
  const now = (await tx.execute(sql`
    SELECT v.d AS date,
           (SELECT SUM(x.brokerage) FROM equity_brokerage_days x WHERE x.tenant_id = ${tenantId}::uuid AND x.trade_date = v.d::date AND x.import_id IS NULL) AS typed,
           (SELECT COUNT(*)::int FROM equity_brokerage_days x WHERE x.tenant_id = ${tenantId}::uuid AND x.trade_date = v.d::date AND x.import_id IS NULL) AS typed_rows,
           (SELECT SUM(c.brokerage) FROM equity_client_brokerage c WHERE c.tenant_id = ${tenantId}::uuid AND c.broker = ${BROKER} AND c.trade_date = v.d::date) AS reported
      FROM jsonb_array_elements_text(${dates}::jsonb) AS v(d)`)).rows as Row[];
  const at = new Map(now.map((r) => [String(r.date), r]));

  const codes = new Map<string, number>();
  for (const r of rows) codes.set(r.code, (codes.get(r.code) ?? 0) + r.brokerage);
  const unlinked = (await tx.execute(sql`
    SELECT f.client_code AS code FROM (SELECT ${tenantId}::uuid AS tenant_id, ${BROKER}::text AS broker, c AS client_code FROM jsonb_array_elements_text(${JSON.stringify([...codes.keys()])}::jsonb) AS e(c)) f
    ${ownerJoin("f")} WHERE i.id IS NULL`)).rows as Row[];

  const periods = JSON.stringify([...new Set(days.map((d) => periodOf(d.date)))]);
  const typedMonths = (await tx.execute(sql`
    SELECT m.period, m.amount FROM equity_brokerage m
     WHERE m.tenant_id = ${tenantId}::uuid AND m.amount <> 0 AND m.period IN (SELECT jsonb_array_elements_text(${periods}::jsonb))
       AND NOT EXISTS (SELECT 1 FROM equity_brokerage_days x WHERE x.tenant_id = m.tenant_id AND to_char(x.trade_date, 'YYYY-MM') = m.period)
     ORDER BY m.period`)).rows as Row[];

  return {
    from: days[0].date,
    to: days[days.length - 1].date,
    clients: codes.size,
    brokerage: round(days.reduce((s, d) => s + d.brokerage, 0)),
    turnover: round(days.reduce((s, d) => s + d.turnover, 0)),
    days: days.map((d) => {
      const r = at.get(d.date);
      return { ...d, typed: r?.typed == null ? null : num(r.typed), typedTwice: num(r?.typed_rows) > 1, reported: r?.reported == null ? null : num(r.reported) };
    }),
    unlinked: unlinked.map((u) => ({ code: String(u.code), brokerage: round(codes.get(String(u.code)) ?? 0) })).sort((a, b) => b.brokerage - a.brokerage),
    typedMonths: typedMonths.map((m) => ({ period: String(m.period), amount: num(m.amount) })),
  };
}

export async function importReport(
  tx: Tx, who: { tenantId: string; userId: string }, rows: ReportRow[], opts: { fileName: string; typed: TypedDays },
): Promise<{ id: string; clients: number; brokerage: number; added: number; updated: number; kept: number }> {
  const t = who.tenantId, days = daysOf(rows), dates = JSON.stringify(days.map((d) => d.date));
  // Two files at the same moment wait for each other, or both would add the day.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"equity-brokerage:" + t}))`);
  const id = String(((await tx.execute(sql`
    INSERT INTO equity_brokerage_imports (tenant_id, broker, file_name, from_date, to_date, created_by)
    VALUES (${t}::uuid, ${BROKER}, ${opts.fileName.slice(0, 200)}, ${days[0].date}::date, ${days[days.length - 1].date}::date, ${who.userId}::uuid) RETURNING id`)).rows[0] as Row).id);

  await tx.execute(sql`DELETE FROM equity_client_brokerage WHERE tenant_id = ${t}::uuid AND broker = ${BROKER}
    AND trade_date IN (SELECT jsonb_array_elements_text(${dates}::jsonb)::date)`);
  for (let i = 0; i < rows.length; i += 1000) {
    await tx.execute(sql`
      INSERT INTO equity_client_brokerage (tenant_id, import_id, broker, trade_date, client_code, partner_code, segment, brokerage, turnover,
                                           delivery_brokerage, intraday_brokerage, online_brokerage, offline_brokerage)
      SELECT ${t}::uuid, ${id}::uuid, ${BROKER}, v.date, v.code, v.partner, v.segment, v.brokerage, v.turnover, v.delivery, v.intraday, v.online, v.offline
        FROM jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + 1000))}::jsonb)
          AS v(date date, code text, partner text, segment text, brokerage numeric, turnover numeric, delivery numeric, intraday numeric, online numeric, offline numeric)`);
  }

  let added = 0, updated = 0, kept = 0;
  const have = (await tx.execute(sql`
    SELECT id, to_char(trade_date, 'YYYY-MM-DD') AS date, import_id FROM equity_brokerage_days
     WHERE tenant_id = ${t}::uuid AND trade_date IN (SELECT jsonb_array_elements_text(${dates}::jsonb)::date)`)).rows as Row[];
  for (const d of days) {
    const same = have.filter((h) => h.date === d.date), typed = same.filter((h) => !h.import_id);
    if (!same.length) {
      await tx.execute(sql`
        INSERT INTO equity_brokerage_days (tenant_id, trade_date, brokerage, turnover, active_clients, import_id, created_by)
        VALUES (${t}::uuid, ${d.date}::date, ${d.brokerage}::numeric, ${d.turnover}::numeric, ${d.clients}::int, ${id}::uuid, ${who.userId}::uuid)`);
      added++;
    } else if (same.length === 1 && (!typed.length || opts.typed === "replace")) {
      await tx.execute(sql`
        UPDATE equity_brokerage_days SET brokerage = ${d.brokerage}::numeric, turnover = ${d.turnover}::numeric, active_clients = ${d.clients}::int,
               import_id = ${typed.length ? null : id}::uuid, updated_at = now()
         WHERE id = ${same[0].id}::uuid AND tenant_id = ${t}::uuid`);
      updated++;
    } else kept++;
  }
  for (const p of new Set(days.map((d) => periodOf(d.date)))) await syncBrokerageMonth(tx, t, p);
  return { id, clients: new Set(rows.map((r) => r.code)).size, brokerage: round(days.reduce((s, d) => s + d.brokerage, 0)), added, updated, kept };
}

export type ImportRow = { id: string; fileName: string; from: string; to: string; brokerage: number; clients: number; byName: string | null; at: string };

/** Reports still holding rows; one a later report replaced in full is not listed. */
export async function listImports(tx: Tx, tenantId: string): Promise<ImportRow[]> {
  const res = await tx.execute(sql`
    SELECT m.id, m.file_name, to_char(m.from_date, 'YYYY-MM-DD') AS f, to_char(m.to_date, 'YYYY-MM-DD') AS t, m.created_at, u.name AS by_name,
           SUM(c.brokerage) AS brokerage, COUNT(DISTINCT c.client_code)::int AS clients
      FROM equity_brokerage_imports m
      JOIN equity_client_brokerage c ON c.import_id = m.id
      LEFT JOIN users u ON u.id = m.created_by
     WHERE m.tenant_id = ${tenantId}::uuid
     GROUP BY m.id, u.name ORDER BY m.created_at DESC LIMIT 20`);
  return (res.rows as Row[]).map((r) => ({
    id: String(r.id), fileName: String(r.file_name), from: String(r.f), to: String(r.t), brokerage: num(r.brokerage), clients: num(r.clients),
    byName: r.by_name ?? null, at: new Date(r.created_at).toISOString(),
  }));
}

/** Takes a report's client rows out, and the trading days it added. Days typed by hand stay. */
export async function removeImport(tx: Tx, tenantId: string, id: string): Promise<boolean> {
  const days = (await tx.execute(sql`
    DELETE FROM equity_brokerage_days WHERE tenant_id = ${tenantId}::uuid AND import_id = ${id}::uuid RETURNING to_char(trade_date, 'YYYY-MM') AS p`)).rows as Row[];
  const gone = (await tx.execute(sql`DELETE FROM equity_brokerage_imports WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid RETURNING id`)).rows.length > 0;
  for (const p of new Set(days.map((d) => String(d.p)))) await syncBrokerageMonth(tx, tenantId, p);
  return gone;
}

export type ClientBrokerage = {
  key: string;
  investorId: string | null;
  /** The client's name, or the DMAT account holder's; null when the code is nobody's yet. */
  name: string | null;
  codes: string[];
  rmName: string | null;
  cash: number;
  fno: number;
  other: number;
  brokerage: number;
  turnover: number;
  days: number;
  lastTraded: string;
};

/** Brokerage by client between two dates (both included), highest first. */
export async function clientBrokerage(tx: Tx, tenantId: string, from: string, to: string): Promise<{ rows: ClientBrokerage[]; typedTotal: number; reportTotal: number }> {
  const res = await tx.execute(sql`
    WITH b AS (
      SELECT * FROM equity_client_brokerage WHERE tenant_id = ${tenantId}::uuid AND trade_date BETWEEN ${from}::date AND ${to}::date
    ), codes AS (SELECT DISTINCT tenant_id, broker, client_code FROM b
    ), own AS (
      SELECT codes.broker, codes.client_code, i.id AS investor_id, COALESCE(i.name, acc.client_name) AS name, COALESCE(i.rm_id, acc.rm_id) AS rm_id
        FROM codes ${ownerJoin("codes")}
    )
    SELECT COALESCE(own.investor_id::text, b.client_code) AS key, own.investor_id, MIN(own.name) AS name, MIN(u.name) AS rm_name,
           array_agg(DISTINCT b.client_code) AS codes, SUM(b.brokerage) AS brokerage, SUM(b.turnover) AS turnover,
           COALESCE(SUM(b.brokerage) FILTER (WHERE lower(b.segment) = 'cash'), 0) AS cash,
           COALESCE(SUM(b.brokerage) FILTER (WHERE lower(b.segment) IN ('futures', 'options')), 0) AS fno,
           COUNT(DISTINCT b.trade_date)::int AS days, to_char(MAX(b.trade_date), 'YYYY-MM-DD') AS last_traded
      FROM b JOIN own ON own.broker = b.broker AND own.client_code = b.client_code
      LEFT JOIN users u ON u.id = own.rm_id
     GROUP BY 1, 2 ORDER BY SUM(b.brokerage) DESC, 1`);
  const rows = (res.rows as Row[]).map((r) => {
    const [brokerage, cash, fno] = [num(r.brokerage), num(r.cash), num(r.fno)];
    return {
      key: String(r.key), investorId: r.investor_id ?? null, name: r.name ?? null, codes: r.codes as string[], rmName: r.rm_name ?? null,
      cash, fno, other: round(brokerage - cash - fno), brokerage, turnover: num(r.turnover), days: num(r.days), lastTraded: String(r.last_traded),
    };
  });
  // The same trading days as entered on the desk, to show when the two differ.
  const typed = (await tx.execute(sql`
    SELECT COALESCE(SUM(d.brokerage), 0) AS s FROM equity_brokerage_days d
     WHERE d.tenant_id = ${tenantId}::uuid AND d.trade_date BETWEEN ${from}::date AND ${to}::date
       AND EXISTS (SELECT 1 FROM equity_client_brokerage c WHERE c.tenant_id = d.tenant_id AND c.trade_date = d.trade_date)`)).rows[0] as Row;
  return { rows, typedTotal: round(num(typed.s)), reportTotal: round(rows.reduce((s, r) => s + r.brokerage, 0)) };
}

/** From now on, and for what is already in, this code is this client's. */
export async function linkCode(tx: Tx, who: { tenantId: string; userId: string }, code: string, investorId: string): Promise<boolean> {
  const res = await tx.execute(sql`
    INSERT INTO equity_client_codes (tenant_id, broker, client_code, investor_id, created_by)
    SELECT ${who.tenantId}::uuid, ${BROKER}, ${code.trim().toUpperCase()}, i.id, ${who.userId}::uuid
      FROM investors i WHERE i.id = ${investorId}::uuid AND i.tenant_id = ${who.tenantId}::uuid AND i.deleted_at IS NULL
    ON CONFLICT (tenant_id, broker, client_code) DO UPDATE SET investor_id = EXCLUDED.investor_id, created_by = EXCLUDED.created_by, updated_at = now()
    RETURNING id`);
  return res.rows.length > 0;
}
