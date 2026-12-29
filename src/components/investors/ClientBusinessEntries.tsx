"use client";

/**
 * The Business Entries card on a client's Portfolio, next to SIPs: every entry
 * booked for the client, one button per type of transaction (SIP, Lumpsum,
 * Switch …) with its count, and All. Rules in lib/investors/business-entry-types.
 */

import { ENTRY_STATUS_LABEL } from "@/lib/business/entry-options";
import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { formatINR } from "@/lib/utils";
import { entryTypes, filterEntries, lineTypeLabel, typeCounts } from "@/lib/investors/business-entry-types";
import type { ClientBusinessEntry } from "@/lib/business/client-entries";

const STATUS_TONE: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  confirmed: "success", emailed: "success", draft: "warning", cancelled: "neutral", rejected: "danger", none: "neutral",
};

const dateOf = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}-${m}-${y}`;
};

export function ClientBusinessEntries({ entries, productLabels }: { entries: ClientBusinessEntry[]; productLabels: Record<string, string> }) {
  const [filter, setFilter] = useState("all");
  const counts = typeCounts(entries);
  const shown = filterEntries(entries, filter);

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
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter business entries by type of transaction">
        {pill("all", "All", entries.length)}
        {counts.map((c) => pill(c.type, c.type, c.count))}
      </div>
      {shown.length === 0 ? (
        <div className="text-sm text-muted-foreground text-center py-6">No {filter === "all" ? "" : `${filter} `}business entries.</div>
      ) : (
        <ul className="divide-y">
          {shown.map((e) => (
            <li key={e.id} className="py-2.5">
              <Link href={`/dashboard/business-entries/${e.id}`} className="flex items-start justify-between gap-3 hover:bg-secondary/50 -mx-2 px-2 rounded-md">
                <div className="min-w-0">
                  <div className="font-medium text-sm truncate">{productLabels[e.productType] ?? e.productType}{e.platform ? <span className="text-muted-foreground font-normal"> · {e.platform}</span> : null}</div>
                  <div className="text-xs text-muted-foreground">{dateOf(e.businessDate)} · {entryTypes(e).join(", ") || "No lines"}</div>
                  {(e.lines ?? []).slice(0, 2).map((l, i) => (
                    <div key={i} className="text-xs text-muted-foreground truncate">
                      {lineTypeLabel(l.t)} · {l.s ?? "—"}{l.a != null ? ` · ${formatINR(Number(l.a))}` : ""}
                    </div>
                  ))}
                  {(e.lines?.length ?? 0) > 2 && <div className="text-xs text-muted-foreground">+{(e.lines?.length ?? 0) - 2} more</div>}
                </div>
                <div className="text-right shrink-0">
                  <div className="font-medium tabular-nums">{formatINR(Number(e.totalAmount))}</div>
                  <Badge tone={STATUS_TONE[e.status] ?? "neutral"}>{ENTRY_STATUS_LABEL[e.status] ?? e.status}</Badge>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
