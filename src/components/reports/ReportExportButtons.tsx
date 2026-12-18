"use client";

/**
 * Export what is on screen: Excel (.xlsx — numbers stay numbers), CSV, or the
 * browser's Print / PDF. The Excel writer is loaded only when someone clicks
 * it, so a report page does not carry it.
 */

import { FileDown, FileSpreadsheet, Printer } from "lucide-react";

type Col = { key: string; label: string };

function stamp(filename: string, ext: string) {
  return `${filename}-${new Date().toISOString().slice(0, 10)}.${ext}`;
}

function cellValue(v: unknown): string | number {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return v;
  const s = String(v);
  // Money and counts arrive from Postgres as numeric strings — keep them numbers
  // in Excel. A code with a leading zero (folio, employee code) stays text.
  if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 16 && !/^-?0\d/.test(s)) return Number(s);
  return s;
}

export function ReportExportButtons({
  rows,
  columns,
  filename,
  print = true,
}: {
  rows: any[];
  columns: Col[];
  filename: string;
  /** Show the Print / PDF button — off for the second and later export sets on one page. */
  print?: boolean;
}) {
  function downloadCsv() {
    const escape = (v: any): string => {
      if (v === null || v === undefined) return "";
      const s = String(v);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const header = columns.map((c) => escape(c.label)).join(",");
    const body = rows.map((r) => columns.map((c) => escape(r[c.key])).join(",")).join("\n");
    const csv = "﻿" + header + "\n" + body; // BOM for Excel
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = stamp(filename, "csv");
    a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadXlsx() {
    const XLSX = await import("xlsx");
    const aoa = [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => cellValue(r[c.key])))];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Report");
    XLSX.writeFile(wb, stamp(filename, "xlsx"));
  }

  const cls = "rounded-md border px-3 py-1.5 text-sm flex items-center gap-1.5 hover:bg-accent";
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <button type="button" onClick={downloadXlsx} className={cls}>
        <FileSpreadsheet className="size-3.5" /> Excel
      </button>
      <button type="button" onClick={downloadCsv} className={cls}>
        <FileDown className="size-3.5" /> CSV
      </button>
      {print && (
        <button type="button" onClick={() => window.print()} className={cls}>
          <Printer className="size-3.5" /> Print / PDF
        </button>
      )}
    </div>
  );
}
