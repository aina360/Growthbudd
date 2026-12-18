"use client";

/**
 * SIP Rejection, Pending & Repurchase — per branch, RMs grouped by desk with
 * desk subtotals + branch total. Read-only, computed live.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { SipRejReport, SipRejRow } from "@/lib/business/sip-rejection-report";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenSipRejection } from "@/lib/reports/board/flatten";

type Payload = { branches: { id: string; name: string }[]; report: SipRejReport | null };

const money = (n: number) => "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const count = (n: number) => n.toLocaleString("en-IN");

// Money columns are indices 0,2,4; count columns 1,3,5.
const isMoneyCol = (i: number) => i % 2 === 0;

export function SipRejectionBoard() {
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
        const res = await fetch(`/api/reports/sip-rejection?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        const d = await res.json();
        setData(d);
        if (d.report?.branchId) setBranch(d.report.branchId);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, branch]);

  const report = data?.report;
  const flat = useMemo(() => (report ? flattenSipRejection(report) : null), [report]);
  const cell = (v: number, i: number) => (isMoneyCol(i) ? money(v) : count(v));
  const rowClass = (k: SipRejRow["kind"]) =>
    k === "branch_total"
      ? "bg-brand-cyan-light/60 font-semibold border-t-2 border-border"
      : k === "desk_total"
        ? "bg-muted/60 font-semibold border-t border-border"
        : "border-t border-border/60";

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [] }}
        busy={loading && !!data}
        exportSpec={flat && report ? { ...flat, filename: `sip-rejection-${report.branchName}-${period}` } : null}
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !report ? (
        <EmptyState title="No branches found" description="Add a branch under Settings to use this report." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            {report.branchName} — {monthLabel(report.period)}
            <InfoTip>
              Rejection &amp; Pending from SIP transactions (by the client&apos;s RM); Add. Purchase from Business Entries.
              Grouped by desk; assign RMs under Settings → Desks.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">{report.branchName}</th>
                  {report.columns.map((c) => (
                    <th key={c} className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r, i) => (
                  <tr key={i} className={rowClass(r.kind)}>
                    <td className={`px-3 py-1.5 ${r.indent ? "pl-6" : ""}`}>{r.label}</td>
                    {r.values.map((v, ci) => (
                      <td key={ci} className="px-3 py-1.5 text-right tabular-nums">
                        {cell(v, ci)}
                      </td>
                    ))}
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
