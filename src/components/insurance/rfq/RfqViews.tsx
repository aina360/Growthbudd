"use client";

/** The RFQ page's three views: a list, a board by step, and how each insurer answers. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { NATURES, typeLabel } from "@/lib/insurance/rfq/core";
import { columnOf, COLUMNS, dueState, type ColumnKey, type InsurerRow, type RfqRow } from "@/lib/insurance/rfq/list-core";
import { cn } from "@/lib/utils";

const TONE: Record<ColumnKey, BadgeTone> = { draft: "neutral", sent: "info", replies: "warning", shared: "info", policy: "warning", won: "success", lost: "neutral" };
const nature = (k: string) => NATURES.find(([n]) => n === k)?.[1] ?? k;
const answered = (r: RfqRow) => r.quotes.filter((q) => q.status !== "awaited").length;
const lowest = (r: RfqRow) => { const p = r.quotes.filter((q) => q.status === "quoted" && q.premium).map((q) => q.premium!); return p.length ? Math.min(...p) : null; };
const href = (r: RfqRow) => `/dashboard/opportunities/${r.opportunityId}`;

function Due({ r, today }: { r: RfqRow; today: string }) {
  const s = dueState(r, today);
  if (!s || !r.quoteDueOn) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", s === "overdue" && "font-medium text-destructive", s === "today" && "font-medium text-warning-foreground")}>
      <CalendarClock className="size-3" aria-hidden /> {s === "today" ? "Due today" : s === "overdue" ? `Overdue, ${formatDate(r.quoteDueOn)}` : formatDate(r.quoteDueOn)}
    </span>
  );
}

export function RfqTable({ rows, today }: { rows: RfqRow[]; today: string }) {
  const router = useRouter();
  const columns: Column<RfqRow>[] = [
    { key: "no", header: "RFQ", cell: (r) => <Link href={href(r)} className="font-medium tabular-nums text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{r.rfqNo}</Link> },
    { key: "client", header: "Client", cell: (r) => <span className="font-medium text-foreground">{r.client}</span> },
    { key: "type", header: "Policy", cell: (r) => <>{typeLabel(r.policyType)}{r.nature !== "new" && <span className="block text-xs text-muted-foreground">{nature(r.nature)}{r.oldPolicyNumber ? ` of ${r.oldPolicyNumber}` : ""}</span>}</> },
    { key: "renewal", header: "Expires", hideWhenEmpty: true, cell: (r) => (r.renewalDueOn ? <span className="tabular-nums">{formatDate(r.renewalDueOn)}</span> : null) },
    { key: "replies", header: "Replies", align: "right", cell: (r) => <span className="tabular-nums">{answered(r)}/{r.quotes.length}</span> },
    { key: "low", header: "Lowest", align: "right", hideWhenEmpty: true, hideOnMobile: true, cell: (r) => { const p = lowest(r); return p ? <span className="tabular-nums">{formatMoneyFull(p)}</span> : null; } },
    { key: "due", header: "Due to client", hideWhenEmpty: true, cell: (r) => (dueState(r, today) ? <Due r={r} today={today} /> : null) },
    { key: "step", header: "Status", cell: (r) => { const c = columnOf(r); return <Badge tone={TONE[c]} raw>{r.later && r.status === "open" ? "Later" : COLUMNS.find((x) => x.key === c)!.label}</Badge>; } },
    { key: "owner", header: "Owner", hideOnMobile: true, cell: (r) => r.ownerName },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.opportunityId} onRowClick={(r) => router.push(href(r))} caption="Requests for quotation" empty={<p className="dash-empty">No RFQ matches these filters.</p>} />;
}

export function RfqBoard({ rows, today, status }: { rows: RfqRow[]; today: string; status: string | undefined }) {
  const columns = COLUMNS.filter((c) => (c.key === "won" || c.key === "lost" ? status === c.key || status === "all" : status !== "won" && status !== "lost"));
  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex min-w-max gap-3">
        {columns.map((col) => {
          const items = rows.filter((r) => columnOf(r) === col.key);
          return (
            <section key={col.key} className="flex w-64 shrink-0 flex-col rounded-xl bg-secondary/50 p-2" aria-label={col.label}>
              <header className="flex items-baseline justify-between gap-2 px-1.5 pb-2 pt-1">
                <h3 className="text-sm font-semibold text-foreground">{col.label}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
              </header>
              <ol className="flex flex-col gap-2">
                {items.length === 0 && <li className="dash-empty px-2 py-3 text-xs">Nothing here</li>}
                {items.map((r) => {
                  const low = lowest(r);
                  return (
                    <li key={r.opportunityId}>
                      <Link href={href(r)} className="block rounded-lg border border-border/70 bg-card p-3 text-sm shadow-sm transition-colors hover:border-primary/40">
                        <div className="truncate font-medium text-foreground">{r.client}</div>
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">{typeLabel(r.policyType)}{r.nature !== "new" ? `, ${nature(r.nature).toLowerCase()}` : ""}</span>
                          {low && <span className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoneyFull(low)}</span>}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
                          <span className="tabular-nums">{r.rfqNo}</span>
                          <span className="tabular-nums">{answered(r)}/{r.quotes.length} replied</span>
                          <Due r={r} today={today} />
                          {r.later && r.status === "open" && <span>Later</span>}
                          {r.status === "lost" && r.lostReason && <span className="truncate">{r.lostReason}</span>}
                          {r.ownerName && <span className="ml-auto truncate">{r.ownerName}</span>}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function InsurerTable({ rows }: { rows: InsurerRow[] }) {
  const n = (key: "asked" | "waiting" | "quoted" | "declined" | "chosen", header: string): Column<InsurerRow> => ({ key, header, align: "right", cell: (r) => <span className="tabular-nums">{r[key]}</span> });
  return (
    <DataTable
      rows={rows} rowKey={(r) => r.insurer} caption="How each insurer answers"
      columns={[
        { key: "insurer", header: "Insurer", cell: (r) => <span className="font-medium text-foreground">{r.insurer}</span> },
        n("asked", "Asked"), n("waiting", "Waiting"), n("quoted", "Quoted"), n("declined", "Declined"),
        { key: "days", header: "Average days to reply", align: "right", cell: (r) => (r.days == null ? null : <span className="tabular-nums">{r.days}</span>) },
        n("chosen", "Chosen by client"),
      ]}
      empty={<p className="dash-empty">No insurer has been asked yet.</p>}
    />
  );
}
