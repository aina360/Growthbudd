"use client";

/** Back-Office "Other Services" — service-request counts per type per branch. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { OtherServicesReport } from "@/lib/service/other-services-report";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenOtherServices } from "@/lib/reports/board/flatten";

type Payload = OtherServicesReport & { branchOptions?: { id: string; name: string }[]; branchId?: string | null };

export function OtherServicesBoard() {
  const toast = useToast();
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const [branch, setBranch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (p: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ period: p });
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/other-services?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        toast.error("Could not load the report.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period, branch);
  }, [period, branch, load]);

  const totals = useMemo(() => {
    if (!data) return [];
    return data.branches.map((_, ci) => data.rows.reduce((sum, r) => sum + (r.counts[ci] ?? 0), 0));
  }, [data]);
  const many = (data?.branches.length ?? 0) > 1;
  const flat = useMemo(() => (data ? flattenOtherServices(data) : null), [data]);
  const branchName = data?.branchOptions?.find((b) => b.id === data.branchId)?.name;

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branchOptions ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `other-services-${branchName ?? "all"}-${period}` } : null}
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data || data.branches.length === 0 ? (
        <EmptyState title="No branches found" description="Add a branch under Settings to use this report." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            Other Services — {monthLabel(data.period)}
            <InfoTip>
              Service requests logged in the month (India time), counted by type and the client&apos;s branch. New
              particulars (IIN, CAN, SWP, Video KYC…) are available as service-request types.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide w-12 text-center">Sr.</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Particulars</th>
                  {data.branches.map((b) => (
                    <th key={b.id} className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">
                      {b.name}
                    </th>
                  ))}
                  {many && <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">All branches</th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={r.label} className="border-t border-border">
                    <td className="px-3 py-1.5 text-center text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-1.5">{r.label}</td>
                    {r.counts.map((c, ci) => (
                      <td key={ci} className={`px-3 py-1.5 text-right tabular-nums ${c === 0 ? "text-muted-foreground" : ""}`}>
                        {c}
                      </td>
                    ))}
                    {many && <td className="px-3 py-1.5 text-right tabular-nums font-medium">{r.counts.reduce((a, c) => a + c, 0)}</td>}
                  </tr>
                ))}
                <tr className="border-t-2 border-border bg-brand-cyan-light/60 font-semibold">
                  <td className="px-3 py-1.5" />
                  <td className="px-3 py-1.5">Total</td>
                  {totals.map((t, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-right tabular-nums">
                      {t}
                    </td>
                  ))}
                  {many && <td className="px-3 py-1.5 text-right tabular-nums">{totals.reduce((a, t) => a + t, 0)}</td>}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
