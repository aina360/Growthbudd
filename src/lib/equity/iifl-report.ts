/**
 * IIFL's "Performance Report - Detailed" (Excel or CSV), read into rows: one
 * per client code, trading day and segment. The file carries a total line at
 * the end, which has to agree with the rows. Pure: no database.
 */

import * as XLSX from "xlsx";

export const BROKER = "IIFL";
export const MAX_ROWS = 50_000;

export type ReportRow = {
  date: string;
  code: string;
  partner: string;
  segment: string;
  brokerage: number;
  turnover: number;
  delivery: number;
  intraday: number;
  online: number;
  offline: number;
};

/** What the person should fix in the file; shown as it is. */
export class ReportError extends Error {
  status = 400;
}

const AMOUNTS = {
  brokerage: "totalbrokerage", turnover: "totalturnover", delivery: "cashdelivery",
  intraday: "cashintraday", online: "onlinebrokerage", offline: "offlinebrokerage",
} as const;
type Amount = keyof typeof AMOUNTS;
const AMOUNT_KEYS = Object.keys(AMOUNTS) as Amount[];

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const head = (v: unknown) => text(v).toLowerCase().replace(/[^a-z]/g, "");
const round = (n: number) => Math.round(n * 100) / 100;

function amount(v: unknown): number | null {
  if (v == null || text(v) === "" || text(v) === "-") return 0;
  const n = typeof v === "number" ? v : Number(text(v).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "30/12/2026" (day first, as IIFL writes it), "2026-12-30", or an Excel date. */
export function reportDate(v: unknown): string | null {
  let y: number, m: number, d: number;
  if (typeof v === "number") {
    const p = XLSX.SSF.parse_date_code(v);
    if (!p) return null;
    [y, m, d] = [p.y, p.m, p.d];
  } else {
    const s = text(v);
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(s), iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
    else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else return null;
  }
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

export function readReport(file: Buffer | Uint8Array, today: string): ReportRow[] {
  let wb: XLSX.WorkBook;
  try {
    // raw: a CSV's 05/01/2027 stays text, or it is read month first.
    wb = XLSX.read(file, { type: "buffer", raw: true });
  } catch {
    throw new ReportError("This file could not be opened. Choose the Excel file as IIFL gives it.");
  }
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const at = rows.slice(0, 20).findIndex((r) => { const h = r.map(head); return h.includes("clientcode") && h.includes("totalbrokerage"); });
    if (at >= 0) return readRows(rows[at].map(head), rows.slice(at + 1), today);
  }
  throw new ReportError("This is not IIFL's Performance Report - Detailed: no ClientCode and TotalBrokerage columns were found.");
}

function readRows(cols: string[], rows: unknown[][], today: string): ReportRow[] {
  const col = (k: string) => cols.indexOf(k);
  const missing = [["date", "Date"], ["typevalue", "TypeValue"], ["totalturnover", "TotalTurnover"]].filter(([k]) => col(k) < 0).map(([, l]) => l);
  if (missing.length) throw new ReportError(`The report has no ${missing.join(", ")} column. Download the "Detailed" report from IIFL.`);
  if (rows.length > MAX_ROWS) throw new ReportError(`The report has more than ${MAX_ROWS.toLocaleString("en-IN")} rows. Import it in smaller periods.`);

  const out = new Map<string, ReportRow>();
  let sum = 0, total: number | null = null;
  rows.forEach((r, i) => {
    const code = text(r[col("clientcode")]).toUpperCase(), rawDate = r[col("date")];
    const n = Object.fromEntries(AMOUNT_KEYS.map((k) => [k, col(AMOUNTS[k]) < 0 ? 0 : amount(r[col(AMOUNTS[k])])])) as Record<Amount, number | null>;
    if (!code) {
      // The total line has no client and no date; anything else without a client is a broken row.
      if (text(rawDate) === "") { if (n.brokerage) total = n.brokerage; return; }
      throw new ReportError(`Row ${i + 1} of the data has no client code.`);
    }
    const date = reportDate(rawDate);
    if (!date) throw new ReportError(`The date of ${code} could not be read: "${text(rawDate).slice(0, 20)}".`);
    if (date > today) throw new ReportError(`The report has a date in the future: ${text(rawDate).slice(0, 20)} (${code}).`);
    const bad = AMOUNT_KEYS.find((k) => n[k] == null);
    if (bad) throw new ReportError(`An amount of ${code} on ${text(rawDate)} could not be read.`);
    const row = { date, code, partner: col("partnercode") < 0 ? "" : text(r[col("partnercode")]).toUpperCase(), segment: text(r[col("typevalue")]) || "Other" };
    const key = [date, code, row.partner, row.segment].join("|"), before = out.get(key);
    out.set(key, { ...row, ...Object.fromEntries(AMOUNT_KEYS.map((k) => [k, round((before?.[k] ?? 0) + n[k]!)])) } as ReportRow);
    sum += n.brokerage!;
  });
  if (!out.size) throw new ReportError("The report has no client rows.");
  if (total != null && Math.abs(total - sum) > 1) {
    throw new ReportError(`The rows add up to ₹${sum.toFixed(2)} but the report's own total is ₹${Number(total).toFixed(2)}. The file looks incomplete; download it again.`);
  }
  return [...out.values()];
}
