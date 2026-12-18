"use client";

/**
 * EFFORTS Plan-vs-Actual board (Finowise). Editable Plan + Actual per activity
 * metric; auto metrics (New Leads, FBPs) can pull their actual from the CRM.
 * One sheet for the whole firm — a branch-locked head is refused by the API.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Save, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { EffortsStatus } from "@/lib/finance/efforts";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { pctOf } from "@/lib/reports/board/flatten";

type Edit = { planned: string; actual: string };

const pctTone = (pct: number | null) =>
  pct == null ? "text-muted-foreground" : pct >= 100 ? "text-success" : pct >= 50 ? "text-warning" : "text-destructive";

export function EffortsBoard() {
  const toast = useToast();
  const [period, setPeriod] = useState(() => defaultBoardMonth());
  const [data, setData] = useState<EffortsStatus | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const hydrate = useCallback((d: EffortsStatus) => {
    setData(d);
    const e: Record<string, Edit> = {};
    for (const r of d.rows) e[r.key] = { planned: r.planned ? String(r.planned) : "", actual: r.actual ? String(r.actual) : "" };
    setEdits(e);
  }, []);

  const load = useCallback(
    async (p: string) => {
      setLoading(true);
      try {
        const res = await fetch(`/api/reports/efforts?period=${p}`, { cache: "no-store" });
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          setRefused(typeof body.error === "string" ? body.error : "This report is not available to you.");
          return;
        }
        if (!res.ok) throw new Error();
        hydrate(await res.json());
      } catch {
        toast.error("Could not load efforts.", "Load failed");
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

  const pullActuals = () => {
    if (!data) return;
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of data.rows) if (r.auto && r.computed != null) next[r.key] = { ...next[r.key], actual: String(r.computed) };
      return next;
    });
    toast.info("Pulled actuals for auto metrics. Review, then Save.", "Pulled from CRM");
  };

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const entries = data.rows.map((r) => ({ metricKey: r.key, planned: num(edits[r.key]?.planned ?? ""), actual: num(edits[r.key]?.actual ?? "") }));
      const res = await fetch("/api/reports/efforts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ period, entries }),
      });
      if (!res.ok) throw new Error();
      hydrate(await res.json());
      toast.success("Efforts saved.", "Saved");
    } catch {
      toast.error("Could not save.", "Save failed");
    } finally {
      setSaving(false);
    }
  };

  // Export what is on screen — the edited Plan / Actual, saved or not.
  const exportSpec = useMemo(() => {
    if (!data) return null;
    return {
      filename: `efforts-${period}`,
      columns: [
        { key: "label", label: "Efforts" },
        { key: "planned", label: "Plan" },
        { key: "actual", label: "Actual" },
        { key: "pct", label: "% achieved" },
      ],
      rows: data.rows.map((r) => {
        const planned = num(edits[r.key]?.planned ?? "");
        const actual = num(edits[r.key]?.actual ?? "");
        return { label: r.label, planned, actual, pct: pctOf(actual, planned) };
      }),
    };
  }, [data, edits, period]);

  if (refused) {
    return <EmptyState title="Not available for a branch view" description={refused} />;
  }

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        busy={loading && !!data}
        exportSpec={exportSpec}
        actions={
          <>
            <Button size="sm" onClick={pullActuals} disabled={loading} icon={<RefreshCw className="size-4" />}>
              Pull actuals
            </Button>
            <Button size="sm" variant="primary" onClick={save} disabled={loading} loading={saving} icon={<Save className="size-4" />}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </>
        }
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data ? (
        <EmptyState title="Could not load efforts" description="Pick the month again to retry." />
      ) : (
        <>
          <div className="flex items-center gap-1 text-sm font-semibold">
            Efforts — {monthLabel(data.period)}
            <InfoTip>
              Set the monthly Plan and record Actuals. &ldquo;Auto&rdquo; metrics (New Leads, FBPs) can be pulled from the CRM;
              the rest are entered manually. EFFORTS × EFFECTIVENESS = RESULT.
            </InfoTip>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border max-w-2xl">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-brand-cyan-light/40 text-left">
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide">Efforts</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Plan</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">Actual</th>
                  <th className="px-3 py-2 font-semibold text-xs uppercase tracking-wide text-right">%</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => {
                  const plan = num(edits[r.key]?.planned ?? "");
                  const act = num(edits[r.key]?.actual ?? "");
                  const pct = plan > 0 ? (act / plan) * 100 : null;
                  return (
                    <tr key={r.key} className="border-t border-border">
                      <td className="px-3 py-1.5">
                        {r.label}
                        {r.auto && <span className="text-2xs text-muted-foreground ml-1">(auto)</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input type="number" min="0" aria-label={`${r.label} — plan`} value={edits[r.key]?.planned ?? ""} onChange={(e) => setEdits((s) => ({ ...s, [r.key]: { ...s[r.key], planned: e.target.value } }))}
                          className="w-24 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" placeholder="0" />
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input type="number" min="0" aria-label={`${r.label} — actual`} value={edits[r.key]?.actual ?? ""} onChange={(e) => setEdits((s) => ({ ...s, [r.key]: { ...s[r.key], actual: e.target.value } }))}
                          className="w-24 text-right tabular-nums bg-transparent border-b border-dashed border-border focus:outline-none focus:border-brand-cyan px-0.5 py-0.5 print:border-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" placeholder="0" />
                      </td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-medium ${pctTone(pct)}`}>
                        {pct != null ? `${pct.toFixed(0)}%` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
