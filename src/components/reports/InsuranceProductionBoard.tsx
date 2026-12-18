"use client";

/**
 * Insurance advisor-production report — Personal Lines + Commercial/General Lines,
 * each category × New/Renewal, for one advisor + FY. Read-only, computed live.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { EmptyState } from "@/components/common/EmptyState";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar, ToolbarSelect } from "@/components/reports/board/MisBoardToolbar";
import type { AdvisorProduction, ProdRow } from "@/lib/insurance/advisor-production";
import { thisFy } from "@/lib/reports/board/periods";
import { flattenProduction } from "@/lib/reports/board/flatten";

type Payload = {
  branches?: { id: string; name: string }[];
  advisors: { id: string; name: string }[];
  production: AdvisorProduction | null;
};

export function InsuranceProductionBoard() {
  const toast = useToast();
  const [fy, setFy] = useState(() => thisFy());
  const [branch, setBranch] = useState("");
  const [advisor, setAdvisor] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (f: string, a: string, b: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ fy: f });
        if (a) qs.set("advisor", a);
        if (b) qs.set("branch", b);
        const res = await fetch(`/api/reports/insurance-production?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        const d = await res.json();
        setData(d);
        if (d.production?.advisorId) setAdvisor(d.production.advisorId);
      } catch {
        toast.error("Could not load insurance production.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(fy, advisor, branch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fy, advisor, branch]);

  const prod = data?.production;
  const flat = useMemo(() => (prod ? flattenProduction(prod) : null), [prod]);
  const pickBranch = (b: string) => {
    setBranch(b);
    setAdvisor(""); // the API opens the branch's first advisor
  };

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="fy"
        value={fy}
        onChange={setFy}
        branch={{ value: branch, onChange: pickBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat && prod ? { ...flat, filename: `insurance-production-${prod.advisorName}-${prod.fiscalYear}` } : null}
      >
        {(data?.advisors.length ?? 0) > 0 && (
          <ToolbarSelect
            label="Advisor"
            value={advisor}
            onChange={setAdvisor}
            options={(data?.advisors ?? []).map((a) => ({ value: a.id, label: a.name }))}
            className="min-w-52"
          />
        )}
      </MisBoardToolbar>

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !prod ? (
        <EmptyState title="No advisors found" description="RMs, branch heads and owners appear here as advisors." />
      ) : (
        <div className="space-y-5">
          <div className="flex items-center justify-center gap-1 font-bold">
            {prod.advisorName}
            <InfoTip>
              Annual premium of policies sold in the FY (risk-cover start in the year), by category and New/Renewal.
              Source: Insurance module. Mark a policy&apos;s &ldquo;Business type&rdquo; (New/Renewal) on the policy form.
            </InfoTip>
          </div>
          <div className="grid md:grid-cols-2 gap-5">
            <LinesTable title={`Personal Lines ${prod.fiscalYear}`} rows={prod.personal} />
            <LinesTable title={`Commercial / General Lines ${prod.fiscalYear}`} rows={prod.commercial} />
          </div>
        </div>
      )}
    </div>
  );
}

function LinesTable({ title, rows }: { title: string; rows: ProdRow[] }) {
  const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totNew = rows.reduce((a, r) => a + r.newPrem, 0);
  const totRen = rows.reduce((a, r) => a + r.renewalPrem, 0);
  return (
    <div className="rounded-xl border border-border overflow-hidden">
      <div className="px-3 py-2 bg-brand-cyan-light/40 font-semibold text-sm">{title}</div>
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left border-b border-border">
            <th className="px-3 py-1.5 font-medium text-xs text-muted-foreground" />
            <th className="px-3 py-1.5 font-medium text-xs text-muted-foreground text-right">New</th>
            <th className="px-3 py-1.5 font-medium text-xs text-muted-foreground text-right">Renewal</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-border/60">
              <td className="px-3 py-1.5">{r.label}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(r.newPrem)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{money(r.renewalPrem)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-border bg-muted/60 font-semibold">
            <td className="px-3 py-1.5">TOTAL</td>
            <td className="px-3 py-1.5 text-right tabular-nums">{money(totNew)}</td>
            <td className="px-3 py-1.5 text-right tabular-nums">{money(totRen)}</td>
          </tr>
          <tr className="bg-brand-cyan-light/30 font-semibold">
            <td className="px-3 py-1.5">Total (New + Renewal)</td>
            <td className="px-3 py-1.5 text-right tabular-nums" colSpan={2}>
              {money(totNew + totRen)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
