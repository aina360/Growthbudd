/**
 * Client-wise booked business — what opens when someone clicks SIP, Lumpsum or
 * Redemption on a business summary: each client, what they did, and every line
 * behind the figure (scheme, folio, amount, date, RTA outcome).
 *
 * Reads the same lines the summaries add up: Business Entries by business date,
 * cancelled ones left out unless a status is asked for. Two RM filters on
 * purpose: `rm` is who booked the entry (the Business dashboard), `crm` is the
 * client's RM (the Owner Dashboard's rule in lib/metrics/entries).
 */

import { sql, type SQL } from "drizzle-orm";
import { BUSINESS_ENTRY_STATUSES, TXN_TYPES } from "@/db/schema/business_entries";
import { ASSET_CLASSES } from "@/db/schema/business_entries";

export const CLIENTWISE_FLAG = "businessEntriesDetail";

/** The chips on the page, and what a summary's bar opens. */
export const TXN_GROUPS = [
  { key: "sip", label: "SIP", types: ["sip", "sip_topup"] },
  { key: "lumpsum", label: "Lumpsum", types: ["lumpsum", "additional_purchase"] },
  { key: "redemption", label: "Redemption", types: ["redemption"] },
  { key: "switch", label: "Switch", types: ["switch"] },
  { key: "stp", label: "STP", types: ["stp"] },
  { key: "swp", label: "SWP", types: ["swp"] },
  { key: "sip_stop", label: "SIP Stop", types: ["sip_stop"] },
  { key: "other", label: "Others", types: ["other"] },
] as const;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const csv = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const within = <T extends string>(v: string | undefined, allowed: readonly T[]): T[] =>
  csv(v).filter((x): x is T => (allowed as readonly string[]).includes(x));

export type ClientwiseFilter = {
  from: string; to: string;
  types: string[]; products: string[]; assets: string[]; statuses: string[]; rmIds: string[]; clientRmIds: string[];
};

/** URL params → filter; anything unknown is ignored. */
export function parseClientwise(sp: Record<string, string | undefined>, dflt: { from: string; to: string }): ClientwiseFilter {
  let from = sp.from && ISO.test(sp.from) ? sp.from : dflt.from;
  let to = sp.to && ISO.test(sp.to) ? sp.to : dflt.to;
  if (from > to) [from, to] = [to, from];
  return {
    from, to,
    types: within(sp.txn, TXN_TYPES),
    // Type keys, built in or added by the firm.
    products: csv(sp.product).filter((x) => /^[a-z0-9_]{1,80}$/.test(x)),
    assets: within(sp.asset, ASSET_CLASSES),
    statuses: within(sp.status, BUSINESS_ENTRY_STATUSES),
    rmIds: csv(sp.rm).filter((x) => UUID.test(x)),
    clientRmIds: csv(sp.crm).filter((x) => UUID.test(x)),
  };
}

/** One-click business-date ranges; `today` is India's. Weeks start on Monday. */
export function datePresets(today: string): Array<{ key: string; label: string; from: string; to: string }> {
  const at = (d: Date) => d.toISOString().slice(0, 10);
  const [y, m, d] = today.split("-").map(Number);
  const day = (n: number) => at(new Date(Date.UTC(y, m - 1, n)));
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return [
    { key: "today", label: "Today", from: today, to: today },
    { key: "week", label: "This week", from: day(d - weekday), to: today },
    { key: "month", label: "This month", from: day(1), to: today },
    { key: "last_month", label: "Last month", from: at(new Date(Date.UTC(y, m - 2, 1))), to: day(0) },
    { key: "fy", label: "This FY", from: `${m >= 4 ? y : y - 1}-04-01`, to: today },
  ];
}

export type ClientwiseLine = {
  entryId: string; investorId: string | null; client: string; date: string; type: string; label: string | null;
  scheme: string | null; fromScheme: string | null; folio: string | null; frequency: string | null; amount: number; status: string; rta: string;
};
export type ClientwiseClient = { key: string; investorId: string | null; name: string; amount: number; lines: ClientwiseLine[] };

const list = (xs: string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `);

function where(tenantId: string, f: ClientwiseFilter, scope: SQL | undefined, withTypes: boolean): SQL {
  const c: SQL[] = [
    sql`e.tenant_id = ${tenantId}::uuid`,
    sql`e.business_date >= ${f.from}::date AND e.business_date <= ${f.to}::date`,
    f.statuses.length ? sql`e.status IN (${list(f.statuses)})` : sql`e.status NOT IN ('cancelled','rejected')`,
  ];
  if (withTypes && f.types.length) c.push(sql`l.txn_type IN (${list(f.types)})`);
  if (f.products.length) c.push(sql`e.product_type IN (${list(f.products)})`);
  if (f.assets.length) c.push(sql`l.asset_class IN (${list(f.assets)})`);
  if (f.rmIds.length) c.push(sql`e.rm_id IN (${sql.join(f.rmIds.map((x) => sql`${x}::uuid`), sql`, `)})`);
  if (f.clientRmIds.length) c.push(sql`COALESCE(i.rm_id, e.rm_id) IN (${sql.join(f.clientRmIds.map((x) => sql`${x}::uuid`), sql`, `)})`);
  if (scope) c.push(scope);
  return sql.join(c, sql` AND `);
}

export const CLIENTWISE_MAX_LINES = 5000;

/** `scope` is the viewer's rule over business_entries alias `e`. */
export async function loadClientwise(tx: any, tenantId: string, f: ClientwiseFilter, scope?: SQL) {
  const from = sql`business_entry_lines l JOIN business_entries e ON e.id = l.entry_id LEFT JOIN investors i ON i.id = e.investor_id`;
  const rows = (await tx.execute(sql`
    SELECT e.id AS entry_id, e.investor_id, COALESCE(i.name, e.client_name) AS client, to_char(e.business_date, 'YYYY-MM-DD') AS d,
           l.txn_type, NULLIF(l.type_label, '') AS type_label, l.scheme_name, l.from_scheme_name,
           COALESCE(NULLIF(l.folio_no, ''), e.folio_no) AS folio, l.frequency, l.amount::float8 AS amount, e.status, l.rta_status
      FROM ${from}
     WHERE ${where(tenantId, f, scope, true)}
     ORDER BY e.business_date DESC, l.sort_order
     LIMIT ${CLIENTWISE_MAX_LINES}
  `)).rows as any[];
  // The chips' totals: the same filters without the type, so switching type never reads as "nothing".
  const byType = (await tx.execute(sql`
    SELECT l.txn_type AS t, COALESCE(SUM(l.amount), 0)::float8 AS amount, COUNT(*)::int AS n
      FROM ${from} WHERE ${where(tenantId, f, scope, false)} GROUP BY 1
  `)).rows as Array<{ t: string; amount: number; n: number }>;
  return {
    clients: groupByClient(rows.map((r) => ({
      entryId: String(r.entry_id), investorId: r.investor_id ? String(r.investor_id) : null, client: r.client ?? "—", date: r.d,
      type: r.txn_type, label: r.type_label, scheme: r.scheme_name, fromScheme: r.from_scheme_name, folio: r.folio,
      frequency: r.frequency, amount: Number(r.amount ?? 0), status: r.status, rta: r.rta_status,
    }))),
    byType: new Map(byType.map((r) => [r.t, { amount: Number(r.amount), n: Number(r.n) }])),
    truncated: rows.length >= CLIENTWISE_MAX_LINES,
  };
}

/** One row per client, largest first; an entry with no linked client groups by the name typed. */
export function groupByClient(lines: ClientwiseLine[]): ClientwiseClient[] {
  const out = new Map<string, ClientwiseClient>();
  for (const l of lines) {
    const key = l.investorId ?? `name:${l.client.trim().toLowerCase()}`;
    const c = out.get(key) ?? { key, investorId: l.investorId, name: l.client, amount: 0, lines: [] };
    c.amount += l.amount;
    c.lines.push(l);
    out.set(key, c);
  }
  return [...out.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

/** Link to the page; empty values are left out. */
export function clientwiseHref(p: Record<string, string | string[] | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    const s = Array.isArray(v) ? v.join(",") : v ?? "";
    if (s) q.set(k, s);
  }
  const s = q.toString();
  return `/dashboard/business-entries/clients${s ? `?${s}` : ""}`;
}
