"use client";

/**
 * A worklist table whose cells keep their own look — chips, progress bars,
 * row actions (Call, Rebalance task, Referral ask, Harvest) — and whose headers
 * sort, Zoho-style (click to sort, again to reverse). The server page passes
 * each row's rendered cells plus the plain values to sort by, so a cell can be
 * anything while sorting stays on data.
 *
 * Use ReportTable for a plain list; use this when a row carries an action or a
 * visual the plain formats cannot draw.
 */

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { nextSort, sortRows, type SortDir, type SortValue } from "./sort";

export type WorklistColumn = {
  key: string;
  label: ReactNode;
  align?: "left" | "right";
  /** Default true. A column of buttons has nothing to sort by. */
  sortable?: boolean;
  /** First click sorts this way — numbers and money largest first. */
  firstDir?: SortDir;
  className?: string;
};

export type WorklistRow = {
  id: string;
  cells: Record<string, ReactNode>;
  sort: Record<string, SortValue>;
};

export function WorklistTable({
  columns,
  rows,
  empty,
  scrollClass = "max-h-screen overflow-auto",
}: {
  columns: WorklistColumn[];
  rows: WorklistRow[];
  empty?: ReactNode;
  scrollClass?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(null);
  const sorted = useMemo(() => (sort ? sortRows(rows, (r) => r.sort[sort.key], sort.dir) : rows), [rows, sort]);

  if (rows.length === 0 && empty) return <>{empty}</>;

  return (
    <div className={scrollClass}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground">
          <tr className="border-b">
            {columns.map((c) => {
              const right = c.align === "right";
              const active = sort?.key === c.key;
              const canSort = c.sortable !== false;
              return (
                <th
                  key={c.key}
                  className={`px-4 py-2 font-medium whitespace-nowrap ${right ? "text-right" : "text-left"} ${c.className ?? ""}`}
                  aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                >
                  {canSort ? (
                    <button
                      type="button"
                      onClick={() => setSort((s) => nextSort(s, c.key, c.firstDir ?? (right ? "desc" : "asc")))}
                      className={`inline-flex items-center gap-1 hover:text-foreground ${right ? "flex-row-reverse" : ""}`}
                    >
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
          {sorted.map((r) => (
            <tr key={r.id} className="border-b last:border-0 hover:bg-secondary/40 align-top">
              {columns.map((c) => (
                <td key={c.key} className={`px-4 py-2.5 ${c.align === "right" ? "text-right tabular-nums" : "text-left"} ${c.className ?? ""}`}>
                  {r.cells[c.key] ?? null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
