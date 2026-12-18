"use client";

/**
 * Unified Growth MIS (Finowise "EFFORTS × EFFECTIVENESS = RESULT") — one screen
 * tying Efforts (Plan vs Actual) to Results (Net Sales + SIP Health), per month.
 * Read-only summary; deep-links to each full report. Each part is its own
 * report's API, so each keeps its own access rule (Efforts is firm-only).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { TableSkeleton } from "@/components/common/Skeleton";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import type { EffortsStatus } from "@/lib/finance/efforts";
import type { SipHealth } from "@/lib/finance/sip-health";
import type { NetSalesMatrix } from "@/lib/business/net-sales-matrix";
import { defaultBoardMonth } from "@/lib/reports/board/periods";
import { flattenGrowthMis } from "@/lib/reports/board/flatten";

const money = (n: number) => "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const pctTone = (pct: number | null) =>
  pct == null ? "" : pct >= 100 ? "text-success" : pct >= 50 ? "text-warning" : "text-destructive";

export function GrowthMisBoard() {
  const toast = useToast();
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const [efforts, setEfforts] = useState<EffortsStatus | null>(null);
  const [sip, setSip] = useState<SipHealth | null>(null);
  const [net, setNet] = useState<NetSalesMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(
    async (p: string) => {
      setLoading(true);
      try {
        const [e, s, nm] = await Promise.all([
          fetch(`/api/reports/efforts?period=${p}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
          fetch(`/api/reports/sip-health?period=${p}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
          fetch(`/api/reports/net-sales?product=__all__&period=${p}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
        ]);
        setEfforts(e);
        setSip(s);
        setNet(nm);
      } catch {
        toast.error("Could not load the Growth MIS.", "Load failed");
      } finally {
        setLoading(false);
        setLoaded(true);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period);
  }, [period, load]);

  const flat = useMemo(() => flattenGrowthMis(efforts, sip, net), [efforts, sip, net]);
  const effortChart = useMemo(
    () => (efforts?.rows ?? []).filter((r) => r.planned > 0 || r.actual > 0).map((r) => ({ label: r.label, planned: r.planned, actual: r.actual })),
    [efforts]
  );

  return (
    <div className="space-y-5">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        busy={loading && loaded}
        exportSpec={loaded && flat.rows.length > 0 ? { ...flat, filename: `growth-mis-${period}` } : null}
      />

      <div className="text-center rounded-xl border border-border bg-brand-cyan-light/30 py-3 font-bold tracking-wide">
        EFFORTS × EFFECTIVENESS = RESULT
      </div>

      {loading && !loaded ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {/* EFFORTS */}
          <Section title="Efforts" href="/dashboard/reports/efforts">
            {efforts ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground text-left">
                    <th className="py-1">Activity</th>
                    <th className="py-1 text-right">Plan</th>
                    <th className="py-1 text-right">Actual</th>
                    <th className="py-1 text-right">%</th>
                  </tr>
                </thead>
                <tbody>
                  {efforts.rows.map((r) => {
                    const pct = r.planned > 0 ? (r.actual / r.planned) * 100 : null;
                    return (
                      <tr key={r.key} className="border-t border-border/50">
                        <td className="py-1">{r.label}</td>
                        <td className="py-1 text-right tabular-nums">{r.planned || "—"}</td>
                        <td className="py-1 text-right tabular-nums">{r.actual || "—"}</td>
                        <td className={`py-1 text-right tabular-nums ${pctTone(pct)}`}>{pct != null ? `${pct.toFixed(0)}%` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <Empty />
            )}
          </Section>

          {/* RESULTS — SIP Health */}
          <Section title="Results — SIP Health" href="/dashboard/reports/sip-health">
            {sip ? (
              <div className="grid grid-cols-2 gap-2 text-sm">
                <Stat label="Live SIP" value={money(sip.liveSip.amount)} />
                <Stat label="Net SIP" value={money(sip.netSip)} tone={sip.netSip >= 0 ? "good" : "bad"} />
                <Stat label="Fresh (New/Exist.)" value={`${money(sip.freshNew)} / ${money(sip.freshExisting)}`} />
                <Stat label="Stopped" value={money(sip.stopped.amount)} tone="bad" />
                <Stat label="Maturing" value={money(sip.maturing.amount)} />
                <Stat label="Bounced" value={money(sip.bounced.amount)} tone="bad" />
              </div>
            ) : (
              <Empty />
            )}
          </Section>

          {/* Efforts: plan against actual, for the activities that have either. */}
          {effortChart.length >= 2 && (
            <div className="md:col-span-2">
              <ReportRowsChart
                rows={effortChart}
                x="label"
                series={[
                  { key: "planned", label: "Plan" },
                  { key: "actual", label: "Actual" },
                ]}
                type="bar"
              />
            </div>
          )}

          {/* RESULTS — Net Sales */}
          <Section title="Results — Net Sales (all products)" href="/dashboard/reports/net-sales" wide>
            {net && net.rows.length ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground text-left">
                    <th className="py-1">Platform</th>
                    <th className="py-1 text-right">Gross</th>
                    <th className="py-1 text-right">Redemption</th>
                    <th className="py-1 text-right">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {net.rows.filter((r) => r.kind === "platform_total").map((r, i) => (
                    <tr key={i} className="border-t border-border/50">
                      <td className="py-1 font-medium">{r.label}</td>
                      <td className="py-1 text-right tabular-nums">{money(r.gross)}</td>
                      <td className="py-1 text-right tabular-nums">{money(r.redemption)}</td>
                      <td className={`py-1 text-right tabular-nums ${r.net < 0 ? "text-destructive" : ""}`}>{money(r.net)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-border font-semibold">
                    <td className="py-1">Total</td>
                    <td className="py-1 text-right tabular-nums">{money(net.total.gross)}</td>
                    <td className="py-1 text-right tabular-nums">{money(net.total.redemption)}</td>
                    <td className={`py-1 text-right tabular-nums ${net.total.net < 0 ? "text-destructive" : ""}`}>{money(net.total.net)}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <Empty />
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function Section({ title, href, children, wide }: { title: string; href: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`rounded-xl border border-border p-4 ${wide ? "md:col-span-2" : ""}`}>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <Link href={href} className="text-xs text-brand-cyan-deep hover:underline inline-flex items-center gap-0.5 print:hidden">
          Open <ArrowRight className="size-3" />
        </Link>
      </div>
      {children}
    </div>
  );
}
function Stat({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-lg border border-border/60 px-3 py-2">
      <div className="text-2xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`font-semibold tabular-nums ${tone === "good" ? "text-success" : tone === "bad" ? "text-destructive" : ""}`}>{value}</div>
    </div>
  );
}
function Empty() {
  return <div className="text-xs text-muted-foreground py-4 text-center">No data for this month.</div>;
}
