"use client";

/**
 * Equity Team MIS — Brokerage / New DMAT / Active Clients: Planned vs Actual-to-
 * date vs % vs this-month vs last-month vs MoM. Planned targets and this-month
 * brokerage are editable inline; New-DMAT / Active-Clients come from the DMAT
 * registry (manage under Direct Equity → DMAT accounts). Firm-only — a
 * branch-locked head is refused by the API.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Save, ArrowUp, ArrowDown } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import type { EquityTeamReport, EquityMetricRow, EquityMonth } from "@/lib/equity/service";
import { defaultBoardMonth, fyAsOfPicks, fyOfMonth, shortMonthLabel } from "@/lib/reports/board/periods";
import { pctOf } from "@/lib/reports/board/flatten";

const money = (n: number) => "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const intf = (n: number) => Math.round(n).toLocaleString("en-IN");
const val = (r: EquityMetricRow, n: number) => (r.isMoney ? money(n) : intf(n));
const pctTone = (pct: number | null) =>
  pct == null ? "text-muted-foreground" : pct >= 100 ? "text-success" : pct >= 50 ? "text-warning" : "text-destructive";

type Payload = EquityTeamReport & { months?: EquityMonth[] };

export function EquityTeamBoard() {
  const toast = useToast();
  const picks = useMemo(() => fyAsOfPicks(), []);
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const fy = fyOfMonth(period);
  const [data, setData] = useState<Payload | null>(null);
  const [planned, setPlanned] = useState<Record<string, string>>({});
  const [brokerage, setBrokerage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const hydrate = useCallback((d: Payload) => {
    setData(d);
    const p: Record<string, string> = {};
    for (const r of d.rows) p[r.key] = r.planned ? String(r.planned) : "";
    setPlanned(p);
    const brk = d.rows.find((r) => r.key === "brokerage");
    setBrokerage(brk && brk.thisMonth ? String(brk.thisMonth) : "");
  }, []);

  const load = useCallback(
    async (per: string) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/reports/equity-team?fy=${fyOfMonth(per)}&period=${per}`, { cache: "no-store" });
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          setRefused(typeof body.error === "string" ? body.error : "This report is not available to you.");
          return;
        }
        if (!res.ok) throw new Error();
        hydrate(await res.json());
      } catch {
        toast.error("Could not load the Equity Team report.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [hydrate, toast]
  );

  useEffect(() => {
    load(period);
  }, [period, load]);

  const num = (s: string) => {
    const x = parseFloat(s);
    return Number.isFinite(x) ? x : 0;
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/equity/inputs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fiscalYear: fy,
          period,
          targets: {
            brokerage: num(planned.brokerage ?? ""),
            newDmat: num(planned.newDmat ?? ""),
            activeClients: num(planned.activeClients ?? ""),
          },
          brokerage: num(brokerage),
        }),
      });
      if (!res.ok) throw new Error();
      // Keep the trend from the last load; this month's brokerage is the one figure saved.
      const saved: EquityTeamReport = await res.json();
      const brk = saved.rows.find((r) => r.key === "brokerage")?.thisMonth ?? 0;
      hydrate({ ...saved, months: (data?.months ?? []).map((m) => (m.period === period ? { ...m, brokerage: brk } : m)) });
      toast.success("Equity Team data saved.", "Saved");
    } catch {
      toast.error("Could not save.", "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const thisLbl = shortMonthLabel(period);
  const prevLbl = data ? shortMonthLabel(data.prevPeriod) : "";

  // What is on screen, with the edited Planned and this-month Brokerage.
  const exportSpec = useMemo(() => {
    if (!data) return null;
    return {
      filename: `equity-team-${period}`,
      columns: [
        { key: "sr", label: "Sr." },
        { key: "label", label: "Equity Team" },
        { key: "planned", label: `Planned (${fy})` },
        { key: "actualToDate", label: `Actual upto ${thisLbl}` },
        { key: "pct", label: "% achieved" },
        { key: "thisMonth", label: thisLbl },
        { key: "lastMonth", label: prevLbl },
        { key: "mom", label: "MoM %" },
      ],
      rows: data.rows.map((r, i) => {
        const plan = num(planned[r.key] ?? "");
        const thisMonth = r.key === "brokerage" ? num(brokerage) : r.thisMonth;
        const mom = r.lastMonth !== 0 ? Math.round(((thisMonth - r.lastMonth) / r.lastMonth) * 1000) / 10 : null;
        return { sr: i + 1, label: r.label, planned: plan, actualToDate: r.actualToDate, pct: pctOf(r.actualToDate, plan), thisMonth, lastMonth: r.lastMonth, mom };
      }),
    };
  }, [data, planned, brokerage, period, fy, thisLbl, prevLbl]);

  const trend = useMemo(() => (data?.months ?? []).map((m) => ({ ...m, label: shortMonthLabel(m.period) })), [data]);

  if (refused) {
    return <EmptyState title="Not available for a branch view" description={refused} />;
  }

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        periodLabel="As of month"
        picks={picks}
        busy={loading && !!data}
        exportSpec={exportSpec}
        actions={
          <Button size="sm" variant="primary" onClick={save} disabled={loading} loading={saving} icon={<Save className="size-4" />}>
            {saving ? "Saving…" : "Save"}
          </Button>
        }
      >
        <Link href="/dashboard/equity" className="text-xs text-brand-cyan-deep hover:underline self-center">
          Manage DMAT accounts →
        </Link>
      </MisBoardToolbar>

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data ? (
        <EmptyState title="Could not load the Equity Team report" description="Pick the month again to retry." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            Equity Team — FY {fy}, as of {thisLbl}
            <InfoTip>
              Enter the FY Planned per metric and this month&apos;s Brokerage; New DMAT &amp; Active Clients compute from the
              DMAT registry. &ldquo;Actual upto&rdquo; is FY-to-date. Brokerage is one figure per month.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide w-10 text-center">Sr.</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Equity Team</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Planned ({fy})</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Actual upto {thisLbl}</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">% Achieved</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">{thisLbl}</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">{prevLbl}</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">MoM</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => {
                  const plan = num(planned[r.key] ?? "");
                  const thisMonth = r.key === "brokerage" ? num(brokerage) : r.thisMonth;
                  const ach = plan > 0 ? (r.actualToDate / plan) * 100 : null;
                  const mom = r.lastMonth !== 0 ? ((thisMonth - r.lastMonth) / r.lastMonth) * 100 : null;
                  const up = thisMonth - r.lastMonth >= 0;
                  return (
                    <tr key={r.key} className="border-t border-border">
                      <td className="px-3 py-1.5 text-center text-muted-foreground">{i + 1}</td>
                      <td className="px-3 py-1.5 font-medium">{r.label}</td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          min="0"
                          aria-label={`${r.label} — planned`}
                          value={planned[r.key] ?? ""}
                          onChange={(e) => setPlanned((s) => ({ ...s, [r.key]: e.target.value }))}
                          className="w-28 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          placeholder="0"
                        />
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{val(r, r.actualToDate)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-medium ${pctTone(ach)}`}>
                        {ach != null ? `${ach.toFixed(0)}%` : "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {r.key === "brokerage" ? (
                          <input
                            type="number"
                            min="0"
                            aria-label={`Brokerage — ${thisLbl}`}
                            value={brokerage}
                            onChange={(e) => setBrokerage(e.target.value)}
                            className="w-28 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            placeholder="0"
                          />
                        ) : (
                          val(r, thisMonth)
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{val(r, r.lastMonth)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${mom == null ? "text-muted-foreground" : up ? "text-success" : "text-destructive"}`}>
                        {mom != null ? (
                          <span className="inline-flex items-center justify-end gap-0.5">
                            {up ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />}
                            {Math.abs(mom).toFixed(0)}%
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* FY month by month up to the "as of" month. */}
          {trend.length >= 2 && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold">Brokerage by month</h3>
                <ReportRowsChart rows={trend} x="label" series={[{ key: "brokerage", label: "Brokerage" }]} type="bar" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold">DMAT accounts by month</h3>
                <ReportRowsChart
                  rows={trend}
                  x="label"
                  series={[
                    { key: "newDmat", label: "New DMAT" },
                    { key: "activeClients", label: "Active at month-end" },
                  ]}
                  type="line"
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
