"use client";

/**
 * The table every report page can use (Zoho-style, 2026-11-19): click a header
 * to sort (again to reverse), a cell can link to its record, numbers and money
 * right-aligned in Indian format, and a sticky header. Sorting is over the rows
 * the page loaded — a report that caps its rows says so itself.
 *
 * Everything is plain data so a server page can render it: a linked column
 * names the row field holding the record id (`link.idKey`) and the page it
 * opens (`link.base`).
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { formatINR, formatDate } from "@/lib/utils";
import { EmptyState } from "@/components/common/EmptyState";

export type ReportColumnFormat = "inr" | "number" | "date" | "pct" | "text";
export type ReportColumn = {
  key: string;
  label: string;
  format?: ReportColumnFormat;
  /** The cell links to `${base}${row[idKey]}` when the row has that id. */
  link?: { base: string; idKey: string };
};

const NUMERIC = new Set<ReportColumnFormat>(["inr", "number", "pct"]);

export function formatReportCell(v: unknown, fmt?: ReportColumnFormat): string {
  if (v === null || v === undefined || v === "") return "—";
  if (fmt === "inr") return formatINR(Number(v));
  if (fmt === "date") return formatDate(v as string);
  if (fmt === "number") return Number(v).toLocaleString("en-IN");
  if (fmt === "pct") return `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  return String(v);
}

function compare(a: unknown, b: unknown, fmt?: ReportColumnFormat): number {
  const blankA = a === null || a === undefined || a === "";
  const blankB = b === null || b === undefined || b === "";
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1; // blanks last, whichever direction
  if (fmt && NUMERIC.has(fmt)) return Number(a) - Number(b);
  if (fmt === "date") return new Date(String(a)).getTime() - new Date(String(b)).getTime();
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== "" && String(b).trim() !== "") return na - nb;
  return String(a).localeCompare(String(b), "en-IN", { numeric: true, sensitivity: "base" });
}

export function ReportTable({
  columns,
  rows,
  emptyTitle = "No data for this report",
  emptyDescription = "Nothing matches these filters.",
  sortable = true,
  maxHeightClass = "max-h-[65vh]",
}: {
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  emptyTitle?: string;
  emptyDescription?: string;
  sortable?: boolean;
  /** Scroll height of the table body; the header stays put. */
  maxHeightClass?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const out = [...rows].sort((a, b) => compare(a[sort.key], b[sort.key], col?.format));
    if (sort.dir === "desc") {
      // Reverse the values but keep blanks last.
      const filled = out.filter((r) => r[sort.key] !== null && r[sort.key] !== undefined && r[sort.key] !== "").reverse();
      const blank = out.filter((r) => r[sort.key] === null || r[sort.key] === undefined || r[sort.key] === "");
      return [...filled, ...blank];
    }
    return out;
  }, [rows, sort, columns]);

  if (rows.length === 0) return <EmptyState title={emptyTitle} description={emptyDescription} />;

  const click = (c: ReportColumn) =>
    setSort((s) =>
      s?.key !== c.key
        ? { key: c.key, dir: c.format && NUMERIC.has(c.format) ? "desc" : "asc" } // money: largest first
        : { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" },
    );

  return (
    <div className={`${maxHeightClass} overflow-auto rounded-lg`}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            {columns.map((c) => {
              const right = c.format && NUMERIC.has(c.format);
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  className={`px-4 py-2 whitespace-nowrap ${right ? "text-right" : "text-left"}`}
                  aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                >
                  {sortable ? (
                    <button type="button" onClick={() => click(c)} className={`inline-flex items-center gap-1 hover:text-foreground ${right ? "flex-row-reverse" : ""}`}>
                      {c.label}
                      {active ? (
                        sort!.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" aria-hidden />
                      )}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => {
                const right = c.format && NUMERIC.has(c.format);
                const text = formatReportCell(r[c.key], c.format);
                const id = c.link ? r[c.link.idKey] : null;
                return (
                  <td key={c.key} className={`px-4 py-2 ${right ? "text-right tabular-nums" : "text-left"}`}>
                    {c.link && id ? (
                      <Link href={`${c.link.base}${String(id)}`} className="font-medium text-primary hover:underline">
                        {text}
                      </Link>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
