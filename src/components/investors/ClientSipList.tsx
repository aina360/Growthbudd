"use client";

/**
 * The SIPs card on a client's Portfolio: Active (Live) SIPs by default, one
 * button per status with its count, and All. Rules in lib/investors/sip-status-filter.
 */

import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { formatINR } from "@/lib/utils";
import {
  defaultSipFilter,
  filterSips,
  sipStatusCounts,
  sipStatusLabel,
} from "@/lib/investors/sip-status-filter";

export type ClientSip = {
  id: string;
  schemeName: string | null;
  schemeCode: string | null;
  frequency: string | null;
  sipDate: number | string | null;
  amount: string | number | null;
  status: string | null;
};

export function ClientSipList({ sips }: { sips: ClientSip[] }) {
  const [filter, setFilter] = useState(() => defaultSipFilter(sips));
  const counts = sipStatusCounts(sips);
  const shown = filterSips(sips, filter);

  const pill = (key: string, label: string, n: number) => {
    const on = filter === key;
    return (
      <button
        key={key}
        type="button"
        aria-pressed={on}
        onClick={() => setFilter(key)}
        className={`rounded-full border px-2.5 py-1 text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
          on ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground border-border hover:bg-secondary"
        }`}
      >
        {label}
        <span className={`tabular-nums ${on ? "opacity-90" : "text-muted-foreground"}`}>{n}</span>
      </button>
    );
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter SIPs by status">
        {counts.map((c) => pill(c.status, sipStatusLabel(c.status), c.count))}
        {pill("all", "All", sips.length)}
      </div>
      {shown.length === 0 ? (
        <div className="text-sm text-muted-foreground text-center py-6">No {filter === "all" ? "" : `${sipStatusLabel(filter).toLowerCase()} `}SIPs.</div>
      ) : (
        <ul className="divide-y">
          {shown.map((s) => (
            <li key={s.id} className="py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium text-sm truncate">{s.schemeName ?? s.schemeCode}</div>
                <div className="text-xs text-muted-foreground capitalize">{s.frequency} · day {s.sipDate}</div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-medium tabular-nums">{formatINR(Number(s.amount))}</div>
                <Badge tone={s.status === "active" ? "success" : "neutral"}>{s.status}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
