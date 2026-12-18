"use client";

/**
 * Branch-wise monthly-metric MIS report — the monthly-meeting table for any
 * metric of the same shape (AUM Status, SIP Book Size, …). Driven by the metric
 * registry (src/lib/finance/metric-config.ts).
 *
 * Pick a month → each branch's value is pre-filled from the live CRM rollup
 * (editable to the firm's authoritative figure); FY targets and external sources
 * carry forward from the prior month. The board computes % achievement and the
 * month-on-month delta, with a WCFW (branch) subtotal and a grand total, then
 * saves the month's snapshot.
 *
 * A branch-locked head sees their branch's row only, read-only (a save
 * replaces the firm's whole sheet).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2, Save, RefreshCw, ArrowUp, ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { METRICS, fyLabel, type MetricKey } from "@/lib/finance/metric-config";
import type { MetricStatus, MetricTrendPoint } from "@/lib/finance/metric-status";
import { defaultBoardMonth, shortMonthLabel } from "@/lib/reports/board/periods";
import { pctOf } from "@/lib/reports/board/flatten";

type Payload = MetricStatus & { trend?: MetricTrendPoint[]; branchLocked?: boolean };

type EditBranch = {
  branchId: string;
  name: string;
  target: string;
  value: string;
  prevValue: number | null;
  liveValue: number;
};
type EditExt = { uid: number; name: string; target: string; value: string; prevValue: number | null };

const num = (s: string | number | null | undefined): number => {
  const x = typeof s === "number" ? s : parseFloat(String(s ?? ""));
  return Number.isFinite(x) ? x : 0;
};
const fmt = (n: number): string =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n: number) => Math.round(n * 100) / 100;

export function MetricStatusBoard({ metricKey }: { metricKey: MetricKey }) {
  const meta = METRICS[metricKey];
  const toast = useToast();
  // The last closed month (the one a monthly review covers), in India time.
  const [period, setPeriod] = useState<string>(() => defaultBoardMonth());
  const [data, setData] = useState<Payload | null>(null);
  const [branchRows, setBranchRows] = useState<EditBranch[]>([]);
  const [extRows, setExtRows] = useState<EditExt[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const uidRef = useRef(1);
  const locked = !!data?.branchLocked;

  const hydrate = useCallback((d: Payload) => {
    setData(d);
    setBranchRows(
      d.branches.map((b) => ({
        branchId: b.branchId as string,
        name: b.name,
        target: b.target != null ? String(b.target) : "",
        value: b.value != null ? String(b.value) : "",
        prevValue: b.prevValue,
        liveValue: b.liveValue ?? 0,
      }))
    );
    setExtRows(
      d.externals.map((e) => ({
        uid: uidRef.current++,
        name: e.name,
        target: e.target != null ? String(e.target) : "",
        value: e.value != null ? String(e.value) : "",
        prevValue: e.prevValue,
      }))
    );
  }, []);

  const load = useCallback(
    async (p: string) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/reports/metric-status?metric=${metricKey}&period=${p}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("load failed");
        hydrate(await res.json());
      } catch {
        toast.error("Could not load this month's figures.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [hydrate, toast, metricKey]
  );

  useEffect(() => {
    load(period);
  }, [period, load]);

  const setBranch = (i: number, key: "target" | "value", v: string) =>
    setBranchRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, [key]: v } : r)));
  const setExt = (i: number, key: "name" | "target" | "value", v: string) =>
    setExtRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, [key]: v } : r)));
  const addExt = () =>
    setExtRows((rows) => [...rows, { uid: uidRef.current++, name: "", target: "", value: "", prevValue: null }]);
  const removeExt = (i: number) => setExtRows((rows) => rows.filter((_, idx) => idx !== i));

  const pullLive = () => {
    setBranchRows((rows) => rows.map((r) => ({ ...r, value: String(r.liveValue) })));
    toast.info(`Branch ${meta.label} reset to the live CRM figure. Review, then Save.`, "Pulled from CRM");
  };

  const branchTotals = useMemo(
    () =>
      branchRows.reduce(
        (a, r) => ({
          target: a.target + num(r.target),
          value: a.value + num(r.value),
          prev: a.prev + num(r.prevValue),
        }),
        { target: 0, value: 0, prev: 0 }
      ),
    [branchRows]
  );
  const extTotals = useMemo(
    () =>
      extRows.reduce(
        (a, r) => ({
          target: a.target + num(r.target),
          value: a.value + num(r.value),
          prev: a.prev + num(r.prevValue),
        }),
        { target: 0, value: 0, prev: 0 }
      ),
    [extRows]
  );
  const grand = {
    target: branchTotals.target + extTotals.target,
    value: branchTotals.value + extTotals.value,
    prev: branchTotals.prev + extTotals.prev,
  };

  const save = async () => {
    setSaving(true);
    try {
      const rows = [
        ...branchRows.map((r) => ({
          sourceType: "branch" as const,
          branchId: r.branchId,
          name: r.name,
          value: num(r.value),
          target: r.target.trim() === "" ? null : num(r.target),
        })),
        ...extRows
          .filter((r) => r.name.trim().length > 0)
          .map((r) => ({
            sourceType: "external" as const,
            name: r.name.trim(),
            value: num(r.value),
            target: r.target.trim() === "" ? null : num(r.target),
          })),
      ];
      const res = await fetch("/api/reports/metric-status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ metric: metricKey, period, rows }),
      });
      if (!res.ok) throw new Error("save failed");
      hydrate(await res.json());
      toast.success(`${meta.title} saved for this month.`, "Saved");
    } catch {
      toast.error("Could not save. Please retry.", "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const asOn = data?.asOnLabel ?? "";
  const prevAsOn = data?.prevAsOnLabel ?? "";
  const targetHdr = `Target ${fyLabel(period)} (${meta.unit})`;
  const valueHdr = `${meta.asOnPrefix} ${asOn} (${meta.unit})`;
  const prevHdr = `${meta.asOnPrefix} ${prevAsOn} (${meta.unit})`;

  // The sheet as on screen (edited cells included), totals in place.
  const exportSpec = useMemo(() => {
    if (!data) return null;
    const line = (sr: number | "", name: string, target: number, value: number, prev: number | null) => ({
      sr,
      name,
      target: round2(target),
      value: round2(value),
      pct: pctOf(value, target),
      prev: prev == null ? null : round2(prev),
      mom: prev == null ? null : round2(value - prev),
    });
    const rows = [
      ...branchRows.map((r, i) => line(i + 1, r.name, num(r.target), num(r.value), r.prevValue)),
      line("", locked ? "Total" : "WCFW Total", branchTotals.target, branchTotals.value, branchTotals.prev),
      ...(locked
        ? []
        : [
            ...extRows.filter((r) => r.name.trim()).map((r, i) => line(branchRows.length + i + 1, r.name, num(r.target), num(r.value), r.prevValue)),
            line("", "Total", grand.target, grand.value, grand.prev),
          ]),
    ];
    return {
      filename: `${meta.slug}-status-${period}`,
      columns: [
        { key: "sr", label: "Sr." },
        { key: "name", label: "Name" },
        { key: "target", label: targetHdr },
        { key: "value", label: valueHdr },
        { key: "pct", label: "% achieved" },
        { key: "prev", label: prevHdr },
        { key: "mom", label: `MoM (${meta.unit})` },
      ],
      rows,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, branchRows, extRows, branchTotals, extTotals, locked, period, targetHdr, valueHdr, prevHdr, meta]);

  const trend = useMemo(
    () => (data?.trend ?? []).map((t) => ({ label: shortMonthLabel(t.period), value: t.value, target: t.target ?? 0 })),
    [data]
  );
  const trendHasTarget = trend.some((t) => t.target > 0);

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        busy={loading && !!data}
        exportSpec={exportSpec}
        actions={
          locked ? null : (
            <>
              <Button size="sm" onClick={pullLive} disabled={loading} icon={<RefreshCw className="size-4" />}>
                Pull live {meta.label} from CRM
              </Button>
              <Button size="sm" variant="primary" onClick={save} disabled={loading} loading={saving} icon={<Save className="size-4" />}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          )
        }
      />

      <div className="text-center hidden print:block">
        <h2 className="text-lg font-bold">
          {meta.title} — As On {asOn}
        </h2>
      </div>

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold print:hidden">
            {meta.title} — As On {asOn}
            <InfoTip>
              {locked
                ? `Your branch's row of the firm's ${meta.title} sheet. The firm's owners edit and save it.`
                : `Branch ${meta.label} is pre-filled from the live CRM figure for that branch — edit any cell to match your authoritative figure, then Save. Targets and external sources carry forward to next month automatically. The previous-month and MoM columns fill in once a prior month is saved.`}
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <Th className="w-12 text-center">Sr.</Th>
                  <Th>Name</Th>
                  <Th className="text-right">{targetHdr}</Th>
                  <Th className="text-right">{valueHdr}</Th>
                  <Th className="text-right">% Achiev.</Th>
                  <Th className="text-right">{prevHdr}</Th>
                  <Th className="text-right">MoM</Th>
                  {!locked && <Th className="w-10 print:hidden" />}
                </tr>
              </thead>
              <tbody>
                {branchRows.map((r, i) => (
                  <tr key={r.branchId} className="border-t border-border">
                    <Td className="text-center text-muted-foreground">{i + 1}</Td>
                    <Td className="font-medium">{r.name}</Td>
                    <Td className="text-right">
                      {locked ? <span className="tabular-nums">{r.target ? fmt(num(r.target)) : "—"}</span> : <NumInput label={`${r.name} — target`} value={r.target} onChange={(v) => setBranch(i, "target", v)} />}
                    </Td>
                    <Td className="text-right">
                      {locked ? <span className="tabular-nums">{fmt(num(r.value))}</span> : <NumInput label={`${r.name} — ${meta.label}`} value={r.value} onChange={(v) => setBranch(i, "value", v)} />}
                    </Td>
                    <Achiev value={num(r.value)} target={num(r.target)} />
                    <Td className="text-right tabular-nums text-muted-foreground">
                      {r.prevValue != null ? fmt(r.prevValue) : "—"}
                    </Td>
                    <Mom value={num(r.value)} prev={r.prevValue} />
                    {!locked && <Td className="print:hidden" />}
                  </tr>
                ))}

                {!locked && <TotalRow label="WCFW Total" t={branchTotals} strong />}

                {!locked &&
                  extRows.map((r, i) => (
                    <tr key={r.uid} className="border-t border-border bg-secondary/60">
                      <Td className="text-center text-muted-foreground">{branchRows.length + i + 1}</Td>
                      <Td>
                        <input
                          value={r.name}
                          aria-label="External source name"
                          onChange={(e) => setExt(i, "name", e.target.value)}
                          placeholder="External source (e.g. Reliance Securities)"
                          className="w-full bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none"
                        />
                      </Td>
                      <Td className="text-right">
                        <NumInput label={`${r.name || "External source"} — target`} value={r.target} onChange={(v) => setExt(i, "target", v)} />
                      </Td>
                      <Td className="text-right">
                        <NumInput label={`${r.name || "External source"} — ${meta.label}`} value={r.value} onChange={(v) => setExt(i, "value", v)} />
                      </Td>
                      <Achiev value={num(r.value)} target={num(r.target)} />
                      <Td className="text-right tabular-nums text-muted-foreground">
                        {r.prevValue != null ? fmt(r.prevValue) : "—"}
                      </Td>
                      <Mom value={num(r.value)} prev={r.prevValue} />
                      <Td className="text-center print:hidden">
                        <button
                          type="button"
                          onClick={() => removeExt(i)}
                          className="btn-icon text-muted-foreground hover:text-destructive"
                          aria-label="Remove source"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </Td>
                    </tr>
                  ))}

                {!locked && (
                  <tr className="print:hidden">
                    <Td />
                    <Td colSpan={6}>
                      <button
                        type="button"
                        onClick={addExt}
                        className="text-xs text-brand-cyan-deep hover:underline inline-flex items-center gap-1"
                      >
                        <Plus className="size-3.5" /> Add external source
                      </button>
                    </Td>
                    <Td />
                  </tr>
                )}

                {!locked && <TotalRow label="Total" t={grand} strong grand />}
              </tbody>
            </table>
          </div>

          {/* Month on month — the saved sheets only (an unsaved month is not drawn as zero). */}
          {trend.length >= 2 && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                {meta.label} by month ({meta.unit})
              </h3>
              <ReportRowsChart
                rows={trend}
                x="label"
                series={trendHasTarget ? [{ key: "value", label: meta.label }, { key: "target", label: "FY target" }] : [{ key: "value", label: meta.label }]}
                type="line"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Th({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <th className={`px-3 py-2 font-semibold text-xs uppercase tracking-wide ${className}`}>{children}</th>;
}
function Td({
  children,
  className = "",
  colSpan,
}: {
  children?: React.ReactNode;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td colSpan={colSpan} className={`px-3 py-1.5 ${className}`}>
      {children}
    </td>
  );
}

function NumInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step="0.01"
      min="0"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-24 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      placeholder="0.00"
    />
  );
}

function Achiev({ value, target }: { value: number; target: number }) {
  if (!(target > 0)) return <Td className="text-right text-muted-foreground">—</Td>;
  const pct = (value / target) * 100;
  const color = pct >= 100 ? "text-success" : pct >= 75 ? "text-warning" : "text-destructive";
  return <Td className={`text-right tabular-nums font-medium ${color}`}>{pct.toFixed(1)}%</Td>;
}

function Mom({ value, prev }: { value: number; prev: number | null }) {
  if (prev == null) return <Td className="text-right text-muted-foreground">—</Td>;
  const delta = value - prev;
  const pct = prev !== 0 ? (delta / prev) * 100 : null;
  const up = delta >= 0;
  const color = up ? "text-success" : "text-destructive";
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <Td className={`text-right tabular-nums ${color}`}>
      <span className="inline-flex items-center justify-end gap-0.5">
        <Icon className="size-3" />
        {fmt(Math.abs(delta))}
        {pct != null && <span className="text-2xs opacity-80">({pct.toFixed(1)}%)</span>}
      </span>
    </Td>
  );
}

function TotalRow({
  label,
  t,
  strong,
  grand,
}: {
  label: string;
  t: { target: number; value: number; prev: number };
  strong?: boolean;
  grand?: boolean;
}) {
  const base = grand ? "bg-brand-cyan-light/60" : "bg-muted/60";
  return (
    <tr className={`border-t-2 border-border ${base} ${strong ? "font-semibold" : ""}`}>
      <Td />
      <Td>{label}</Td>
      <Td className="text-right tabular-nums">{fmt(t.target)}</Td>
      <Td className="text-right tabular-nums">{fmt(t.value)}</Td>
      <Achiev value={t.value} target={t.target} />
      <Td className="text-right tabular-nums">{fmt(t.prev)}</Td>
      <Mom value={t.value} prev={t.prev} />
      <Td className="print:hidden" />
    </tr>
  );
}
