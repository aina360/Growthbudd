"use client";

/**
 * Branch + RM-wise business report ("Anand DK SIP", "… Equity Lumpsum",
 * "… Liquid Lumpsum", "… Insurance"). Pick a branch + month → each branch RM is a
 * row with the kind's columns (computed live from Business Entries / Insurance),
 * plus an "Outside to our" residual and a TOTAL. Read-only.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import { RM_MATRIX, type RmMatrixKey } from "@/lib/business/rm-matrix-config";
import type { RmMatrix, MatrixRow } from "@/lib/business/rm-matrix";
import { defaultBoardMonth } from "@/lib/reports/board/periods";
import { flattenRmMatrix } from "@/lib/reports/board/flatten";

const fmt = (n: number): string =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function BranchRmMatrix({ kind }: { kind: RmMatrixKey }) {
  const meta = RM_MATRIX[kind];
  const toast = useToast();
  const [period, setPeriod] = useState<string>(() => defaultBoardMonth());
  const [branchId, setBranchId] = useState<string>("");
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [matrix, setMatrix] = useState<RmMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(
    async (p: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ kind, period: p });
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/branch-rm?${qs.toString()}`, { cache: "no-store" });
        if (!res.ok) throw new Error("load failed");
        const data = await res.json();
        setBranches(data.branches ?? []);
        setMatrix(data.matrix ?? null);
        if (data.matrix?.branchId) setBranchId(data.matrix.branchId);
      } catch {
        toast.error("Could not load this report.", "Load failed");
      } finally {
        setLoading(false);
        setLoaded(true);
      }
    },
    [kind, toast]
  );

  useEffect(() => {
    load(period, branchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, branchId, kind]);

  const net = (v: number[]): number => (v[0] ?? 0) - (v[1] ?? 0);
  const flat = useMemo(() => (matrix ? flattenRmMatrix(matrix) : null), [matrix]);

  const renderValueCells = (row: MatrixRow) => (
    <>
      {meta.columns.map((c, i) => (
        <Td key={c.key} className="text-right tabular-nums">
          {fmt(row.values[i] ?? 0)}
        </Td>
      ))}
      {meta.hasNet && (
        <Td className={`text-right tabular-nums ${net(row.values) < 0 ? "text-destructive" : ""}`}>
          {fmt(net(row.values))}
        </Td>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branchId, onChange: setBranchId, options: branches }}
        busy={loading && loaded}
        exportSpec={flat && matrix ? { ...flat, filename: `${meta.slug}-${matrix.branchName}-${period}` } : null}
      />

      <div className="text-center hidden print:block">
        <h2 className="text-lg font-bold">
          {matrix?.title ?? meta.title} — As On {matrix?.asOnLabel ?? ""}
        </h2>
      </div>

      {loading && !loaded ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !matrix ? (
        <EmptyState title="No branches found" description="Add a branch under Settings to use this report." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold print:hidden">
            {matrix.title} — As On {matrix.asOnLabel}
            <InfoTip>
              Computed live from {meta.source === "insurance" ? "the Insurance module (annual premium)" : "Business Entries"}.
              Each RM in the branch is a row; &ldquo;Outside to our&rdquo; is the branch business not booked by a branch RM.
              {kind === "sip" && " SIP Stop is captured via the “SIP Stop” transaction type on a business entry."}
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <Th className="w-12 text-center">Sr.</Th>
                  <Th>Name</Th>
                  {meta.columns.map((c) => (
                    <Th key={c.key} className="text-right">
                      {c.label}
                    </Th>
                  ))}
                  {meta.hasNet && <Th className="text-right">Net</Th>}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((r, i) => (
                  <tr key={r.rmId ?? i} className="border-t border-border">
                    <Td className="text-center text-muted-foreground">{i + 1}</Td>
                    <Td className="font-medium">{r.name}</Td>
                    {renderValueCells(r)}
                  </tr>
                ))}

                <tr className="border-t border-border bg-secondary/60">
                  <Td className="text-center text-muted-foreground">{matrix.rows.length + 1}</Td>
                  <Td>{matrix.outside.name}</Td>
                  {renderValueCells(matrix.outside)}
                </tr>

                <tr className="border-t-2 border-border bg-brand-cyan-light/60 font-semibold">
                  <Td />
                  <Td>{matrix.total.name}</Td>
                  {renderValueCells(matrix.total)}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Th({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <th className={`px-3 py-2 font-semibold text-xs uppercase tracking-wide ${className}`}>{children}</th>;
}
function Td({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <td className={`px-3 py-1.5 ${className}`}>{children}</td>;
}
