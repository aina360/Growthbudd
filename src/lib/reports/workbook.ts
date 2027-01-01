/**
 * Run a saved report for a file: the Excel / CSV export (GET …/export) and the
 * Excel attachment on a scheduled or sent email use the same rows, so the file
 * someone downloads and the one in their inbox never differ.
 *
 * A file always says which client a record is of, whatever columns the report
 * chose; a summary or matrix file also lists its records on a second sheet, as
 * the totals alone name nobody (CSV holds the first sheet only).
 */

import * as XLSX from "xlsx";
import type { Tx } from "@/db/client";
import type { SQL } from "drizzle-orm";
import type { SavedReport } from "@/db/schema";
import type { FilterAST } from "@/lib/filter/ast";
import { getCatalog } from "@/lib/filter/catalog";
import { defaultColumns, runDetailed, runMatrix, runSummary, type DetailedResult, type MatrixDef, type MatrixResult, type SummaryDef, type SummaryGroupNode, type SummaryResult } from "./run";
import type { CategoryColumn } from "./categories";

/** The most rows a file carries (Zoho's detailed export goes to 50,000; ours runs in one request). */
export const FILE_ROW_LIMIT = 20000;

export type Aoa = (string | number)[][];
export type Sheet = { name: string; aoa: Aoa };

const NUMERIC = new Set(["currency", "number", "integer"]);

/** The field that names the client (or lead) on a subject's rows, if it has one. */
export function clientColumn(subject: string): string | null {
  const keys = new Set(getCatalog(subject).fields.map((f) => f.key));
  if (keys.has("client_name")) return "client_name";
  return (subject === "investor" || subject === "lead") && keys.has("name") ? "name" : null;
}

/** A detailed file's columns: the report's, with the client named first where it did not choose to. */
export function fileColumns(subject: string, chosen: string[] | null | undefined): string[] {
  const columns = chosen?.length ? chosen : defaultColumns(subject);
  const client = clientColumn(subject);
  return client && !columns.includes(client) ? [client, ...columns] : columns;
}

/** A grouped file's record columns: what it is grouped by, the client, then the report's record columns. */
export function recordColumns(subject: string, groups: string[], chosen: string[] | null | undefined): string[] {
  // "business_date@month" groups by month; a record shows its own date.
  const grouped = groups.filter(Boolean).map((g) => g.split("@")[0]);
  const client = clientColumn(subject);
  return [...new Set([...grouped, ...(client ? [client] : []), ...(chosen?.length ? chosen : defaultColumns(subject))])];
}

function fmt(v: unknown): string | number {
  if (v == null) return "";
  if (typeof v === "number") return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

export function detailedAoa(d: DetailedResult): Aoa {
  // Postgres hands money over as text: keep it a number, so Excel can add it up.
  const cell = (v: unknown, type: string) => (NUMERIC.has(type) && v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fmt(v));
  const out: Aoa = [d.columns.map((c) => c.label), ...d.rows.map((row) => d.columns.map((c) => cell(row[c.key], c.type)))];
  if (d.total > d.rows.length) out.push([`Only the first ${d.rows.length} of ${d.total} records are listed. Filter the report to get the rest.`]);
  return out;
}

export function matrixAoa(m: MatrixResult): Aoa {
  return [[m.groupByLabel, ...m.colLabels, "Total"], ...m.rows.map((row) => [row.label, ...row.cells, row.total])];
}

/** Flatten a summary report into a grouped AOA: group cols + Records + aggregates. */
export function summaryAoa(s: SummaryResult): Aoa {
  const g = !!s.growthLabel;
  const header = [...s.groupLabels, "Records", ...s.aggregateDefs.map((a) => a.label), ...(g ? [s.growthLabel as string] : [])];
  const out: Aoa = [header];
  const walk = (node: SummaryGroupNode, depth: number) => {
    const row: (string | number)[] = new Array(s.groupLabels.length).fill("");
    row[depth] = node.label;
    out.push([...row, node.count, ...node.aggregates, ...(g ? [depth === 0 && node.growth != null ? `${node.growth}%` : ""] : [])]);
    for (const c of node.children ?? []) walk(c, depth + 1);
  };
  for (const root of s.tree) walk(root, 0);
  const grandRow: (string | number)[] = new Array(s.groupLabels.length).fill("");
  grandRow[0] = "Grand Total";
  out.push([...grandRow, s.grand.count, ...s.grand.aggregates, ...(g ? [""] : [])]);
  return out;
}

/** Run a saved report (optionally with the viewer's quick filter) into the sheets of a file. */
export async function reportSheets(
  tx: Tx,
  r: SavedReport,
  opts: { tenantId: string; scope?: SQL; extraAst?: FilterAST | null },
): Promise<Sheet[]> {
  const base = {
    subject: r.subject,
    ast: r.ast as FilterAST | null,
    extraAst: opts.extraAst ?? null,
    tenantId: opts.tenantId,
    scope: opts.scope,
    categories: r.categories as CategoryColumn[] | null,
  };
  const records = (columns: string[], sort?: { field: string; dir: "asc" | "desc" } | null) =>
    runDetailed(tx, { ...base, columns, sort, limit: FILE_ROW_LIMIT, maxRows: FILE_ROW_LIMIT });

  if (r.reportType === "matrix") {
    const def = r.matrix as MatrixDef;
    const rows = await records(recordColumns(r.subject, [def.groupBy, def.pivot ?? ""], null));
    return [{ name: "Report", aoa: matrixAoa(await runMatrix(tx, { ...base, matrix: def })) }, { name: "Records", aoa: detailedAoa(rows) }];
  }
  if (r.reportType === "summary") {
    const def = r.summary as SummaryDef;
    // The totals sheet needs no detail rows: the records sheet carries them all.
    const totals = await runSummary(tx, { ...base, summary: { ...def, showDetailRows: false } });
    const rows = await records(recordColumns(r.subject, def.groupBy ?? [], def.columns), def.sort);
    return [{ name: "Report", aoa: summaryAoa(totals) }, { name: "Records", aoa: detailedAoa(sortByGroups(rows, def.groupBy ?? [])) }];
  }
  const d = await records(fileColumns(r.subject, r.columns as string[] | null), r.sort as { field: string; dir: "asc" | "desc" } | null);
  return [{ name: "Report", aoa: detailedAoa(d) }];
}

/** The records in the order the report groups them (the sort within a group is kept). */
function sortByGroups(d: DetailedResult, groups: string[]): DetailedResult {
  const keys = groups.map((g) => g.split("@")[0]);
  const text = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));
  const rows = [...d.rows].sort((a, b) => {
    for (const k of keys) {
      const by = text(a[k]).localeCompare(text(b[k]));
      if (by) return by;
    }
    return 0;
  });
  return { ...d, rows };
}

export function aoaToXlsx(aoa: Aoa): Buffer {
  return sheetsToXlsx([{ name: "Report", aoa }]);
}

export function sheetsToXlsx(sheets: Sheet[]): Buffer {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.aoa), s.name);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export function aoaToCsv(aoa: Aoa): string {
  return XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(aoa));
}

export function fileSlug(s: string) {
  return (s || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}
