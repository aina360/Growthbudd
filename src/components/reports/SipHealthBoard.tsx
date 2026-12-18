"use client";

/** SIP Health pack + EFFORTS snapshot — Live SIP, Net SIP, Maturing, Bounced. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { TableSkeleton } from "@/components/common/Skeleton";
import { InfoTip } from "@/components/dashboards/my/InfoTip";
import { MisBoardToolbar } from "@/components/reports/board/MisBoardToolbar";
import type { SipHealth } from "@/lib/finance/sip-health";
import { defaultBoardMonth, monthLabel } from "@/lib/reports/board/periods";
import { flattenSipHealth } from "@/lib/reports/board/flatten";

type Payload = SipHealth & { branches?: { id: string; name: string }[]; branchId?: string | null };

const money = (n: number) => "₹ " + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

function Card({ title, value, sub, tone }: { title: string; value: string; sub?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-xl border border-border p-4">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{title}</div>
      <div className={`text-xl font-bold mt-1 tabular-nums ${tone === "good" ? "text-success" : tone === "bad" ? "text-destructive" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

export function SipHealthBoard() {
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
        const res = await fetch(`/api/reports/sip-health?${qs}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        setData(await res.json());
      } catch {
        toast.error("Could not load SIP health.", "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    load(period, branch);
  }, [period, branch, load]);

  const flat = useMemo(() => (data ? flattenSipHealth(data) : null), [data]);
  const branchName = data?.branches?.find((b) => b.id === data.branchId)?.name;

  return (
    <div className="space-y-4">
      <MisBoardToolbar
        grain="month"
        value={period}
        onChange={setPeriod}
        branch={{ value: branch, onChange: setBranch, options: data?.branches ?? [], allLabel: "All branches" }}
        busy={loading && !!data}
        exportSpec={flat ? { ...flat, filename: `sip-health-${branchName ?? "all"}-${period}` } : null}
      />

      {loading && !data ? (
        <div aria-busy="true"><TableSkeleton rows={4} /></div>
      ) : !data ? null : (
        <div className="space-y-6">
          <div>
            <h2 className="text-sm font-semibold mb-2 flex items-center gap-1">
              SIP Health — {monthLabel(data.period)}
              {branchName ? ` · ${branchName}` : ""}
              <InfoTip>
                Live SIP from the client book; Fresh/Stopped from Business Entries (SIP / SIP-Stop); Maturing from SIP
                end-dates; Bounced from SIP transactions. Efforts are actuals booked this month.
              </InfoTip>
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Card title="Live SIP (book)" value={money(data.liveSip.amount)} sub={`${data.liveSip.count} SIPs`} />
              <Card title="Fresh SIP (this month)" value={money(data.fresh.amount)} sub={`New ${money(data.freshNew)} · Existing ${money(data.freshExisting)}`} tone="good" />
              <Card title="Stopped SIP (this month)" value={money(data.stopped.amount)} sub={`${data.stopped.count} stopped`} tone="bad" />
              <Card title="Net SIP" value={money(data.netSip)} sub="Fresh − Stopped" tone={data.netSip >= 0 ? "good" : "bad"} />
              <Card title="Maturing this month" value={money(data.maturing.amount)} sub={`${data.maturing.count} SIPs`} />
              <Card title="Bounced / Rejected" value={money(data.bounced.amount)} sub={`${data.bounced.count} this month`} tone="bad" />
            </div>
          </div>

          <div>
            <h2 className="text-sm font-semibold mb-2">Efforts (this month)</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Card title="New Leads" value={String(data.efforts.newLeads)} />
              <Card title="Review Meetings done" value={String(data.efforts.reviewsDone)} />
              <Card title="Tasks completed" value={String(data.efforts.tasksCompleted)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
