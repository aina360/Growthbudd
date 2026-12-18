"use client";

/**
 * Redemption-by-Client report. Branch + month selectors; redemptions grouped
 * Contact Owner (RM) → client, with desk / branch subtotals and a grand total.
 * A client name opens the client's record. Read-only, computed live.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { RedemptionRow } from "@/lib/business/redemption-report";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenRedemption } from "@/lib/reports/board/flatten";

type Payload = {
  branches: { id: string; name: string }[];
  period: string;
  asOnLabel: string;
  rows: RedemptionRow[];
  grandTotal: number;
};

const fmt = (n: number): string =>
  "₹ " + n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

export function RedemptionReportBoard() {
  const toast = useToast();
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const [branch, setBranch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refused, setRefused] = useState<string | null>(null);

  const load = useCallback(
    async (p: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ period: p });
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/redemption?${qs}`, { cache: "no-store" });
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          setRefused(typeof body.error === "string" ? body.error : "This report is not available to you.");
          return;
        }
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        toast.error("Could not load the redemption report.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period, branch);
  }, [period, branch, load]);

  const flat = useMemo(() => (data && data.rows.length ? flattenRedemption(data.rows) : null), [data]);
  const branchName = data?.branches.find((b) => b.id === branch)?.name;

  const rowClass = (k: RedemptionRow["kind"]) =>
    k === "firm_total"
      ? "bg-brand-cyan-light/60 font-semibold border-t-2 border-border"
      : k === "branch_total"
        ? "bg-brand-cyan-light/30 font-semibold border-t border-border"
        : k === "desk_total"
          ? "bg-secondary/60 font-medium border-t border-border"
          : k === "rm_total"
            ? "border-t border-dashed border-border font-medium"
            : "border-t border-border/60";

  if (refused) {
    return <EmptyState title="Not available to you" description={refused} />;
  }

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `redemption-${branchName ?? "all"}-${period}` } : null}
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data || data.rows.length <= 1 ? (
        <EmptyState title="No redemptions" description={`No redemptions booked in ${monthLabel(period)}${branchName ? ` at ${branchName}` : ""}.`} />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            Redemptions — {monthLabel(data.period)}
            {branchName ? ` · ${branchName}` : ""}
            <InfoTip>
              Redemptions booked in the month, grouped by contact owner (RM) → client, with desk, branch and firm
              subtotals. Source: redemption entries in Business Entries.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Contact Owner</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Client Name</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className={rowClass(r.kind)}>
                    {r.kind === "client" ? (
                      <>
                        <td className="px-3 py-1.5">{r.owner ?? ""}</td>
                        <td className="px-3 py-1.5">
                          {r.investorId ? (
                            <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium text-primary hover:underline">
                              {r.client}
                            </Link>
                          ) : (
                            r.client
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.amount)}</td>
                      </>
                    ) : r.kind === "rm_total" ? (
                      <>
                        <td className="px-3 py-1.5" />
                        <td className="px-3 py-1.5 text-right pr-6">TOTAL</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.amount)}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-1.5" colSpan={2}>
                          {r.label}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.amount)}</td>
                      </>
                    )}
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
