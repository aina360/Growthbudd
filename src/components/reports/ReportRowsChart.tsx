"use client";

/**
 * Chart a report's rows — a trend (rows by day / month) or a split (rows by
 * source / status) — through the same chart custom reports use. Recharts is
 * loaded only when a page actually has a chart.
 *
 * `series` are the numeric columns to draw; `x` the column that labels each
 * row. Rows arrive newest-first from most trend reports, so `chronological`
 * turns them oldest-first for a left-to-right line.
 */

import dynamic from "next/dynamic";
import { useMemo } from "react";
import { formatReportCell, type ReportColumnFormat } from "./ReportTable";

const ReportChart = dynamic(() => import("./ReportChart"), {
  ssr: false,
  loading: () => <div className="skeleton h-72 w-full rounded-xl" />,
});

export function ReportRowsChart({
  rows,
  x,
  xFormat,
  series,
  type = "bar",
  chronological = false,
  limit,
}: {
  rows: Record<string, unknown>[];
  x: string;
  xFormat?: ReportColumnFormat;
  series: { key: string; label: string }[];
  type?: "bar" | "line" | "area" | "pie" | "donut";
  chronological?: boolean;
  /** Draw only the largest N rows (a split with many small slices). */
  limit?: number;
}) {
  const matrix = useMemo(() => {
    const ordered = chronological ? [...rows].reverse() : rows;
    return {
      groupByLabel: x,
      colLabels: series.map((s) => s.label),
      rows: ordered.map((r) => {
        const cells = series.map((s) => Number(r[s.key] ?? 0) || 0);
        const label = formatReportCell(r[x], xFormat);
        return { key: label, label, cells, total: cells.reduce((a, b) => a + b, 0) };
      }),
    };
  }, [rows, x, xFormat, series, chronological]);

  if (matrix.rows.length < 2) return null;
  return (
    <div className="card-surface p-5 print:break-inside-avoid">
      <ReportChart chartType={type} matrix={matrix} limit={limit ?? null} />
    </div>
  );
}
