/**
 * The export engine behind every module's Export button.
 *
 *   1. Permission — `data.export` (clients: `investor.bulk_export`) AND the
 *      module's own view permission. Owner always.
 *   2. Columns — only the module's declared list; a personal-data column the
 *      firm's licence hides is never offered and never exported.
 *   3. Rows — the module's `where`: tenant, the viewer's access scope, and the
 *      list page's current filters, so the file matches the screen.
 *      An Excel or CSV file starts with "Record ID" whatever was picked; a PDF report does not.
 *   4. A file too big to be complete is refused, never cut short.
 *   5. Every export is written to the audit trail (DPDP: who took which
 *      fields of how many records, under what filter).
 */

import * as XLSX from "xlsx";
import { sql, type SQL } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import type { SessionUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { loadTenantLicense } from "@/lib/auth/license";
import { isFieldAllowed } from "@/lib/auth/field-gate";
import { recordAudit } from "@/lib/audit";
import { loadPdfBrand } from "@/lib/client-portal/pdf";
import { breakdownOf, PDF_MAX_ROWS, renderExportPdf } from "./pdf";
import { showDay } from "./helpers";
import type { ExportColumn, ExportModule, PiiClass } from "./types";

export const MAX_EXPORT_ROWS = 50_000;

export class ExportError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function canExportModule(session: SessionUser, mod: ExportModule): boolean {
  return can(session.roles, mod.exportCapability ?? "data.export", session.permissions) && mod.canView(session);
}

/** Whether the firm has this module at all (always, unless it sits behind a per-firm switch). */
export async function exportModuleEnabled(session: SessionUser, mod: ExportModule): Promise<boolean> {
  return mod.enabled ? mod.enabled(session) : true;
}

/** Licence keys checked for each personal-data class. */
const PII_FIELDS: Record<PiiClass, string[]> = {
  pan: ["pan"],
  phone: ["phone"],
  email: ["email"],
  dob: ["pan", "dob"],
  address: ["address"],
  bank: ["bank", "bank_details"],
};

/** The columns this person may export from this module. */
export async function exportableColumns(session: SessionUser, module: ExportModule): Promise<ExportColumn[]> {
  const mod = { ...module, columns: module.columns.filter((c) => !c.cap || can(session.roles, c.cap, session.permissions)) };
  const piiGated = mod.piiGated !== false && mod.columns.some((c) => c.pii);
  if (!piiGated && !mod.columns.some((c) => c.flag)) return mod.columns;
  const license = await loadTenantLicense(session.tenantId, session.roles);
  const subject = mod.piiSubject ?? "investor";
  return mod.columns.filter((c) =>
    (!c.flag || license.featureFlags?.[c.flag] === true) &&
    (!piiGated || !c.pii || PII_FIELDS[c.pii].every((f) => isFieldAllowed(license, subject, f))));
}

function cell(v: unknown, kind: ExportColumn["kind"]): unknown {
  if (v == null) return "";
  if (kind === "money" || kind === "number") {
    const n = Number(v);
    return Number.isFinite(n) ? n : "";
  }
  if (kind === "bool") return v === true || v === "t" || v === "true" ? "Yes" : "No";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") return JSON.stringify(v);
  return v;
}

/** The column's value, blank on rows its mask hides. A mask nobody defined hides the value. */
export function maskedColumn(c: ExportColumn, masks: Record<string, SQL>): SQL {
  if (!c.mask) return c.sql;
  return sql`CASE WHEN ${masks[c.mask] ?? sql`FALSE`} THEN ${c.sql} END`;
}

/** The rows this viewer gets, one `c<i>` key per picked column (one over the ceiling at most). */
export async function selectExportRows(
  tx: Tx, session: SessionUser, mod: ExportModule, picked: ExportColumn[], params: URLSearchParams,
): Promise<Array<Record<string, unknown>>> {
  const conds = await mod.where(tx, session, params);
  const masks = mod.masks && picked.some((c) => c.mask) ? await mod.masks(tx, session) : {};
  const select = sql.join(picked.map((c, i) => sql`${maskedColumn(c, masks)} AS ${sql.raw(`"c${i}"`)}`), sql`, `);
  const r = await tx.execute(sql`
    SELECT ${select}
      FROM ${mod.from}
     WHERE ${conds.length ? sql.join(conds, sql` AND `) : sql`TRUE`}
     ${mod.orderBy ? sql`ORDER BY ${mod.orderBy}` : sql``}
     LIMIT ${MAX_EXPORT_ROWS + 1}
  `);
  return r.rows as Array<Record<string, unknown>>;
}

export type ExportFile = { body: Buffer; fileName: string; contentType: string; rows: number };

export async function runExport(
  session: SessionUser,
  mod: ExportModule,
  fields: string[],
  format: "xlsx" | "csv" | "pdf",
  params: URLSearchParams,
  clientMeta: Record<string, unknown> = {},
): Promise<ExportFile> {
  if (!(await exportModuleEnabled(session, mod))) throw new ExportError("Unknown module", 404);
  if (!canExportModule(session, mod)) throw new ExportError("You don't have permission to export this.", 403);
  const allowed = await exportableColumns(session, mod);
  const byKey = new Map(allowed.map((c) => [c.key, c]));
  // Keep the module's column order, whatever order the keys arrived in.
  const picked = allowed.filter((c) => fields.includes(c.key));
  if (!picked.length) throw new ExportError("Choose at least one field to export.");
  if (fields.some((f) => !byKey.has(f))) throw new ExportError("One of the chosen fields can't be exported.", 403);
  const pdf = format === "pdf" ? mod.pdf : undefined;
  if (format === "pdf" && !pdf) throw new ExportError("This list can't be exported as PDF.");
  // A spreadsheet always carries the record's id first; a printed report does not.
  const inFile: ExportColumn[] = pdf ? picked : [{ key: "record_id", label: "Record ID", sql: mod.recordId }, ...picked];
  // The report reads a few extra values beside the picked ones: the record's id and the total's type.
  const selected: ExportColumn[] = pdf
    ? [
        ...picked.map((c) => (pdf.sql?.[c.key] ? { ...c, sql: pdf.sql[c.key] } : c)),
        { key: "_record", label: "", sql: pdf.record.id },
        ...(pdf.breakdown ? [{ key: "_by", label: "", sql: pdf.breakdown.by }] : []),
      ]
    : inFile;

  const { found: rows, brand } = await withTenant(session.tenantId, async (tx) => {
    const found = await selectExportRows(tx, session, mod, selected, params);
    if (pdf && found.length > PDF_MAX_ROWS) {
      throw new ExportError(
        `A PDF holds up to ${PDF_MAX_ROWS.toLocaleString("en-IN")} rows. Narrow the list with the filters, or export to Excel.`,
      );
    }
    if (found.length > MAX_EXPORT_ROWS) {
      throw new ExportError(
        `This list has more than ${MAX_EXPORT_ROWS.toLocaleString("en-IN")} rows — too many for one file. Narrow it with the filters and export in parts.`,
      );
    }
    const pii = [...new Set(picked.map((c) => c.pii).filter(Boolean))];
    await recordAudit(tx, {
      tenantId: session.tenantId,
      actorUserId: session.userId,
      action: `${mod.key}.export`,
      entityType: "export",
      entityId: session.tenantId,
      ...(pii.length ? { piiAccessed: Object.fromEntries(pii.map((p) => [p as string, true])) } : {}),
      after: { module: mod.key, count: found.length, fields: picked.map((c) => c.key), filters: Object.fromEntries(params), format },
      ...clientMeta,
    } as any);
    return { found, brand: pdf ? await loadPdfBrand(tx, session.tenantId) : null };
  }, { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles });

  const stamp = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  if (pdf) {
    // Drawn after the transaction: the logo is fetched over the network.
    const values = rows.map((row) => picked.map((c, i) => cell(row[`c${i}`], c.kind)));
    const count = new Set(rows.map((row) => row[`c${picked.length}`])).size;
    const amountAt = pdf.breakdown ? picked.findIndex((c) => c.key === pdf.breakdown!.amountKey) : -1;
    const { period, filters } = pdf.describe(params);
    const n = (v: number, one: string, many: string) => `${v.toLocaleString("en-IN")} ${v === 1 ? one : many}`;
    const time = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
    const body = await renderExportPdf({
      title: pdf.title,
      firm: {
        name: brand?.displayName || brand?.legalName || "", arn: brand?.arn ?? null, logoUrl: brand?.logoUrl ?? null,
        primaryColor: brand?.primaryColor ?? null, secondaryColor: brand?.secondaryColor ?? null,
      },
      subtitles: [
        period,
        count === rows.length ? n(count, pdf.record.one, pdf.record.many) : `${n(count, pdf.record.one, pdf.record.many)}, ${n(rows.length, "line", "lines")}`,
        `Generated ${showDay(stamp)}, ${time}${session.name ? ` by ${session.name}` : ""}`,
      ],
      filters,
      columns: picked.map((c) => ({ label: c.label, kind: c.kind })),
      rows: values,
      breakdown: amountAt >= 0
        ? { label: pdf.breakdown!.label, rows: breakdownOf(rows.map((row, r) => ({ label: row[`c${picked.length + 1}`], amount: values[r][amountAt] }))) }
        : null,
    });
    return { body, fileName: `${mod.fileName}-${stamp}.pdf`, contentType: "application/pdf", rows: rows.length };
  }

  const data = rows.map((row) => Object.fromEntries(inFile.map((c, i) => [c.label, cell(row[`c${i}`], c.kind)])));
  const sheet = XLSX.utils.json_to_sheet(data, { header: inFile.map((c) => c.label) });
  // Sensible column widths: the heading or the longest of the first 200 values.
  sheet["!cols"] = inFile.map((c) => ({
    wch: Math.min(48, Math.max(c.label.length, ...data.slice(0, 200).map((r) => String(r[c.label] ?? "").length)) + 2),
  }));

  if (format === "csv") {
    // BOM so Excel opens ₹ and names in UTF-8.
    const csv = "﻿" + XLSX.utils.sheet_to_csv(sheet);
    return { body: Buffer.from(csv, "utf8"), fileName: `${mod.fileName}-${stamp}.csv`, contentType: "text/csv; charset=utf-8", rows: rows.length };
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, mod.label.slice(0, 31));
  const body = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    body,
    fileName: `${mod.fileName}-${stamp}.xlsx`,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    rows: rows.length,
  };
}
