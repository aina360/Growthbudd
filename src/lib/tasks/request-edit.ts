/**
 * Editing a saved task's requests — add a scheme, change one, remove one — on
 * the same table the New task form uses (every firm, 2026-12-22; before that
 * one firm could only correct the rows it had). Pure; tested.
 *
 * A task keeps its rows in one of three shapes, by age: `request.lines` (the
 * request table), `request.rows` (one request type, several schemes) or flat
 * fields (2026-10-01). `storedLines` reads all of them as table rows and a save
 * always writes `lines`.
 */

import { REQUEST_TYPE_BY_KEY, categoryOfType, type RequestDetails } from "./request-types";
import { channelOfLines, lineColumns, taskTypeForLines, totalOfLines, type LineMode } from "./request-lines";
import type { TableLine, TxnStatus } from "./request-table-rules";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** The client a task's requests are for: its linked client, or the older subject link. */
export const requestClientId = (t: { relatedInvestorId?: string | null; subjectType?: string | null; subjectId?: string | null }): string | null =>
  t.relatedInvestorId ?? (t.subjectType === "investor" ? t.subjectId ?? null : null);

const clean = (l: Obj): TableLine =>
  Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false)) as unknown as TableLine;

/**
 * The task's requests as table rows. A request task with nothing typed (an
 * imported or automatic one) gives one row holding only its request.
 */
export function storedLines(type: string | null | undefined, meta: unknown, client: { id: string; name: string }): TableLine[] {
  const m = obj(meta);
  const r = obj(m.request) as RequestDetails & { lines?: unknown; kycMode?: unknown };
  if (Array.isArray(r.lines) && r.lines.length) return r.lines as TableLine[];

  // `multi_…` and the old bare "financial" are not requests of their own.
  const requestKey = type && REQUEST_TYPE_BY_KEY[type] ? type : "";
  const cols = lineColumns(REQUEST_TYPE_BY_KEY[requestKey]);
  const mode = (requestKey === "kyc_renewal" ? r.kycMode : m.boChannel) as LineMode | undefined;
  const base = { investorId: client.id, investorName: client.name, requestKey, ...(cols.has("mode") ? { mode } : {}) };
  if (Array.isArray(r.rows) && r.rows.length) return r.rows.map((x) => clean({ ...base, ...x }));

  const amount = m.boValue != null && Number.isFinite(Number(m.boValue)) ? Number(m.boValue) : undefined;
  const units = r.units ? Number(r.units) : undefined;
  return [
    clean({
      ...base,
      schemeName: r.toScheme ?? r.scheme,
      fromSchemeName: r.toScheme ? r.scheme : undefined,
      amount: cols.has("amount") || !requestKey ? amount : undefined,
      units: Number.isFinite(units) ? units : undefined,
      allUnits: r.allUnits,
      folio: r.folio,
      frequency: r.frequency,
      txnStatus: (r as { txnStatus?: unknown }).txnStatus,
      ...(typeof (r as { booked?: unknown }).booked === "boolean" ? { booked: (r as { booked: boolean }).booked } : {}),
    }),
  ];
}

/**
 * What the editor opened on, as a short mark. The save sends it back, and one
 * that no longer matches means somebody else changed the requests meanwhile.
 */
export function requestMark(type: string | null | undefined, meta: unknown): string {
  const m = obj(meta);
  return markOf([type ?? "", m.request ?? null, m.boValue ?? null, m.boChannel ?? null]);
}

/**
 * One row's mark, without its status (and what it booked) and member name: marking one row leaves the
 * others' marks as they were.
 */
export function rowMark(line: TableLine): string {
  const { txnStatus: _s, booked: _b, investorName: _n, ...rest } = line;
  return markOf(rest);
}

/** The task's meta with one row's status set, in whichever shape the task stores its rows. */
export function setRowStatus(meta: unknown, index: number, status: TxnStatus): Obj {
  const m: Obj = { ...obj(meta) };
  const r = obj(m.request);
  const put = (x: Obj): Obj => {
    const { txnStatus: _s, ...rest } = x;
    return status === "pending" ? rest : { ...rest, txnStatus: status };
  };
  const list = (["lines", "rows"] as const).find((k) => Array.isArray(r[k]) && (r[k] as unknown[]).length);
  m.request = list ? { ...r, [list]: (r[list] as Obj[]).map((x, i) => (i === index ? put(x) : x)) } : put(r);
  return m;
}

/** The task's meta with each row marked as in Business Entries or not. */
export function setRowsBooked(meta: unknown, booked: (boolean | undefined)[]): Obj {
  const m: Obj = { ...obj(meta) };
  const r = obj(m.request);
  const put = (x: Obj, on: boolean | undefined): Obj => {
    const { booked: _b, ...rest } = x;
    return on === undefined ? rest : { ...rest, booked: on };
  };
  const list = (["lines", "rows"] as const).find((k) => Array.isArray(r[k]) && (r[k] as unknown[]).length);
  m.request = list ? { ...r, [list]: (r[list] as Obj[]).map((x, i) => put(x, booked[i])) } : put(r, booked[0]);
  return m;
}

function markOf(value: unknown): string {
  // Keys in one order: Postgres and the browser may hold the same object differently.
  const flat = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(flat) : v && typeof v === "object" ? Object.entries(v as Obj).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, flat(x)]) : v;
  const s = JSON.stringify(flat(value));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${h.toString(36)}`;
}

/** May this row's request be on a task of this type? Its own category, or one it already holds. */
export function requestAllowed(type: string | null | undefined, held: Pick<TableLine, "requestKey">[], requestKey: string): boolean {
  const req = REQUEST_TYPE_BY_KEY[requestKey];
  return !!req && (req.category === categoryOfType(type) || held.some((l) => l.requestKey === requestKey));
}

/** The task's type and meta with these rows: type, total and mode follow them, as on a new task. */
export function applyRequestLines(
  task: { type: string | null | undefined; meta: unknown },
  before: TableLine[],
  lines: TableLine[],
): { type: string; meta: Obj } {
  const meta: Obj = { ...obj(task.meta) };
  // What the older shapes held is in the rows now; anything else on the request stays.
  const { rows: _r, scheme: _s, toScheme: _t, folio: _f, sipDate: _d, frequency: _q, units: _u, allUnits: _a, kycMode: _k, txnStatus: _x, booked: _b, ...kept } = obj(meta.request);
  // The instalment date of a 2026-10-01 task has no column in the table.
  meta.request = { ...kept, ...(_d ? { sipDate: _d } : {}), lines };

  const total = totalOfLines(lines);
  if (total != null) meta.boValue = total;
  else if (totalOfLines(before) != null) delete meta.boValue;

  const channel = channelOfLines(lines);
  if (channel) meta.boChannel = channel;
  else if ([...before, ...lines].some((l) => lineColumns(REQUEST_TYPE_BY_KEY[l.requestKey]).has("mode"))) delete meta.boChannel;

  return { type: taskTypeForLines(lines), meta };
}
