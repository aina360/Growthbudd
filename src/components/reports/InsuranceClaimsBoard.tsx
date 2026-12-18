"use client";

/** Insurance Claims summary — Logged / Settled / Pending / File-not-received. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { ClaimRow } from "@/lib/insurance/claims-summary";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenClaims } from "@/lib/reports/board/flatten";

type Payload = { branches: { id: string; name: string }[]; period: string; rows: ClaimRow[] };

const money = (n: number | null) => (n == null ? "" : "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 }));

export function InsuranceClaimsBoard() {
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
        const res = await fetch(`/api/reports/insurance-claims?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        toast.error("Could not load claims.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period, branch);
  }, [period, branch, load]);

  const flat = useMemo(() => (data ? flattenClaims(data.rows) : null), [data]);
  const branchName = data?.branches.find((b) => b.id === branch)?.name;

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `insurance-claims-${branchName ?? "all"}-${period}` } : null}
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            Claims — {monthLabel(period)}
            {branchName ? ` · ${branchName}` : ""}
            <InfoTip>
              Logged = intimated in the month; Settled = settled in the month; Pending &amp; File-Not-Received are the
              current open snapshot. Source: Insurance Claims module.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border max-w-2xl">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide w-12 text-center">Sr.</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Claim Data</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">In Numbers</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Amount</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Claim Settled</th>
                </tr>
              </thead>
              <tbody>
                {(data?.rows ?? []).map((r, i) => (
                  <tr key={r.label} className="border-t border-border">
                    <td className="px-3 py-1.5 text-center text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-1.5 font-medium">{r.label}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{r.count}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(r.amount)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{money(r.settled)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
