"use client";

/**
 * SIF Business — FY Target vs Actual % with the Branch → Desk roll-up. Targets
 * are editable on desk rows (and on branches without desks); subtotals, the
 * "(No desk)" residual and the WCFW total are computed live. Actuals come from
 * SIF business booked in the FY.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import type { SifStatus, SifRow, SifMonth } from "@/lib/business/sif-status";
import { shortMonthLabel, thisFy } from "@/lib/reports/board/periods";
import { flattenSif } from "@/lib/reports/board/flatten";

type Payload = SifStatus & { months?: SifMonth[]; branches?: { id: string; name: string }[]; branchId?: string | null };

const fmt = (n: number): string =>
  "₹ " + n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const pctTone = (p: number | null) =>
  p == null ? "text-muted-foreground" : p >= 100 ? "text-success" : p >= 50 ? "text-warning" : "text-destructive";

export function SifStatusBoard() {
  const toast = useToast();
  const [fy, setFy] = useState<string>(() => thisFy());
  const [branch, setBranch] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({}); // scopeId -> target string
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const hydrate = useCallback((d: Payload) => {
    setData(d);
    const e: Record<string, string> = {};
    for (const r of d.rows) if (r.editable && r.scopeId) e[r.scopeId] = String(r.target || "");
    setEdits(e);
  }, []);

  const load = useCallback(
    async (f: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ fy: f });
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/sif-status?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        hydrate(await res.json());
      } catch {
        toast.error("Could not load SIF status.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [hydrate, toast]
  );

  useEffect(() => {
    load(fy, branch);
  }, [fy, branch, load]);

  const num = (s: string) => {
    const x = parseFloat(s);
    return Number.isFinite(x) ? x : 0;
  };

  // Live recompute of subtotals/total from current edits.
  const rows = useMemo(() => {
    if (!data) return [];
    const targetOf = (r: SifRow) => (r.editable && r.scopeId ? num(edits[r.scopeId] ?? "") : r.target);
    // First pass: editable + actual stay; recompute branch_total/firm_total targets.
    const out = data.rows.map((r) => ({ ...r, target: targetOf(r) }));
    // branch_total target = sum of preceding desk rows since last total; firm = sum branch-level.
    let deskSum = 0;
    let firmSum = 0;
    for (let i = 0; i < out.length; i++) {
      const r = out[i];
      if (r.kind === "desk") deskSum += r.target;
      else if (r.kind === "branch_total") {
        r.target = deskSum;
        firmSum += deskSum;
        deskSum = 0;
      } else if (r.kind === "branch") {
        firmSum += r.target;
      } else if (r.kind === "firm_total") {
        r.target = firmSum;
      }
    }
    return out;
  }, [data, edits]);

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const targets = data.rows
        .filter((r) => r.editable && r.scopeId && r.scopeType)
        .map((r) => ({ scopeType: r.scopeType as "branch" | "desk", scopeId: r.scopeId as string, target: num(edits[r.scopeId as string] ?? "") }));
      const res = await fetch("/api/reports/sif-status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fiscalYear: fy, targets, branch: branch || null }),
      });
      if (!res.ok) throw new Error();
      hydrate(await res.json());
      toast.success("SIF targets saved.", "Saved");
    } catch {
      toast.error("Could not save targets.", "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const pct = (a: number, t: number) => (t > 0 ? (a / t) * 100 : null);
  const branchName = data?.branches?.find((b) => b.id === data.branchId)?.name;
  const flat = useMemo(() => (rows.length ? flattenSif(rows) : null), [rows]);
  const trend = useMemo(() => (data?.months ?? []).map((m) => ({ label: shortMonthLabel(m.period), actual: m.actual })), [data]);
  const anyActual = trend.some((t) => t.actual > 0);

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="fy"
        value={fy}
        onChange={setFy}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `sif-status-${branchName ?? "all"}-${fy}` } : null}
        actions={
          <Button size="sm" variant="primary" onClick={save} disabled={loading || !data} loading={saving} icon={<Save className="size-4" />}>
            {saving ? "Saving…" : "Save targets"}
          </Button>
        }
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data || rows.length === 0 ? (
        <EmptyState title="No branches found" description="Add branches (and desks) under Settings to set SIF targets." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            SIF Business — FY {fy}
            {branchName ? ` · ${branchName}` : ""}
            <InfoTip>
              Enter the FY target on each desk row (and on branches without desks). Branch subtotals, the &ldquo;(No
              desk)&rdquo; residual and the WCFW total are computed. Actual = SIF business booked in the year, attributed by
              the booking RM&apos;s desk/branch. Set up desks under Settings → Desks.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">SIF Business</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Target {fy}</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Actual {fy}</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = pct(r.actual, r.target);
                  const isTotal = r.kind === "branch_total" || r.kind === "firm_total";
                  const rowCls =
                    r.kind === "firm_total"
                      ? "bg-brand-cyan-light/60 font-semibold border-t-2 border-border"
                      : r.kind === "branch_total"
                        ? "bg-muted/60 font-semibold border-t border-border"
                        : r.kind === "unassigned"
                          ? "bg-secondary/60 border-t border-border text-muted-foreground"
                          : "border-t border-border";
                  return (
                    <tr key={i} className={rowCls}>
                      <td className={`px-3 py-1.5 ${r.indent && !isTotal ? "pl-7" : ""}`}>{r.label}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {r.editable && r.scopeId ? (
                          <input
                            type="number"
                            min="0"
                            aria-label={`${r.label} — target`}
                            value={edits[r.scopeId] ?? ""}
                            onChange={(e) => setEdits((s) => ({ ...s, [r.scopeId as string]: e.target.value }))}
                            className="w-36 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            placeholder="0"
                          />
                        ) : (
                          fmt(r.target)
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.actual)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${pctTone(p)}`}>
                        {p != null ? `${p.toFixed(0)}%` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* SIF booked month by month through the FY. */}
          {anyActual && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">SIF booked by month — FY {fy}</h3>
              <ReportRowsChart rows={trend} x="label" series={[{ key: "actual", label: "SIF booked" }]} type="bar" />
            </div>
          )}
        </>
      )}
    </div>
  );
}
