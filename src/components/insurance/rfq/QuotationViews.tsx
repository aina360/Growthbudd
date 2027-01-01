"use client";

/** The Quotations page's two views: a list and a board by where the client stands. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { formatDate, formatMoneyFull } from "@/lib/format";
import { NATURES } from "@/lib/insurance/rfq/core";
import { endsSoon, offered, QUOTATION_COLUMNS, quotationStatus, type QuotationKey, type QuotationRow } from "@/lib/insurance/rfq/quotations-core";
import { cn } from "@/lib/utils";

const TONE: Record<QuotationKey, BadgeTone> = { draft: "neutral", client: "info", rejected: "danger", expired: "danger", approved: "warning", won: "success", lost: "neutral" };
const nature = (k: string | null) => (k && k !== "new" ? NATURES.find(([n]) => n === k)?.[1] ?? k : null);
const href = (r: QuotationRow) => `/dashboard/opportunities/${r.opportunityId}`;
const count = (n: number) => `${n} option${n === 1 ? "" : "s"}`;

function Offer({ r }: { r: QuotationRow }) {
  if (r.chosen) return <>{r.chosen.insurer}<span className="block text-xs text-muted-foreground">Client chose{r.chosen.premium ? `, ${formatMoneyFull(r.chosen.premium)}` : ""}</span></>;
  const o = offered(r);
  return o && <>{o.option.insurer}<span className="block text-xs text-muted-foreground">{o.suggested ? "Our suggestion" : r.options.length > 1 ? "Lowest" : "Only quote"}, {formatMoneyFull(o.option.premium)}</span></>;
}

export function QuotationTable({ rows, today }: { rows: QuotationRow[]; today: string }) {
  const router = useRouter();
  const columns: Column<QuotationRow>[] = [
    { key: "client", header: "Client", cell: (r) => <><Link href={href(r)} className="font-medium text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{r.client}</Link><span className="block text-xs tabular-nums text-muted-foreground">{r.rfqNo ?? "Without RFQ"}{r.version > 1 ? `, version ${r.version}` : ""}{r.direct && <Badge tone="neutral" raw className="ml-1.5">Direct</Badge>}</span></> },
    { key: "policy", header: "Policy", cell: (r) => <>{r.policy}{nature(r.nature) && <span className="block text-xs text-muted-foreground">{nature(r.nature)}</span>}</> },
    { key: "offer", header: "Offered", cell: (r) => <Offer r={r} /> },
    { key: "options", header: "Options", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular-nums">{r.options.length}</span> },
    { key: "valid", header: "Valid until", hideWhenEmpty: true, cell: (r) => (r.validTill ? (
      <span className={cn("tabular-nums", quotationStatus(r, today) === "expired" && "font-medium text-destructive", endsSoon(r, today) && "font-medium text-warning-foreground")}>{formatDate(r.validTill)}</span>
    ) : null) },
    { key: "status", header: "Status", cell: (r) => {
      const k = quotationStatus(r, today);
      const more = k === "approved" ? r.next?.text ?? r.stageName : k === "won" ? r.next?.text ?? r.policyNumber : k === "lost" ? r.lostReason : k === "rejected" ? r.rejected : r.later ? "Later" : r.sharedOn ? `Sent ${formatDate(r.sharedOn)}` : null;
      return <><Badge tone={TONE[k]} raw>{QUOTATION_COLUMNS.find((c) => c.key === k)!.label}</Badge>{more && <span className="mt-0.5 block text-xs text-muted-foreground">{more}</span>}</>;
    } },
    { key: "rm", header: "RM", hideOnMobile: true, hideWhenEmpty: true, cell: (r) => r.rmName },
    { key: "owner", header: "Owner", hideOnMobile: true, cell: (r) => r.ownerName },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(r) => r.opportunityId} onRowClick={(r) => router.push(href(r))} caption="Quotations" empty={<p className="dash-empty">No quotation matches these filters.</p>} />;
}

export function QuotationBoard({ rows, today, status }: { rows: QuotationRow[]; today: string; status: string | undefined }) {
  const columns = QUOTATION_COLUMNS.filter((c) => (c.key === "won" || c.key === "lost" ? status === c.key || status === "all" : status !== "won" && status !== "lost" && (c.key !== "rejected" || rows.some((r) => quotationStatus(r, today) === "rejected"))));
  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex min-w-max gap-3">
        {columns.map((col) => {
          const items = rows.filter((r) => quotationStatus(r, today) === col.key);
          return (
            <section key={col.key} className="flex w-64 shrink-0 flex-col rounded-xl bg-secondary/50 p-2" aria-label={col.label}>
              <header className="flex items-baseline justify-between gap-2 px-1.5 pb-2 pt-1">
                <h3 className="text-sm font-semibold text-foreground">{col.label}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">{items.length}</span>
              </header>
              <ol className="flex flex-col gap-2">
                {items.length === 0 && <li className="dash-empty px-2 py-3 text-xs">Nothing here</li>}
                {items.map((r) => {
                  const o = offered(r), insurer = r.chosen?.insurer ?? o?.option.insurer, premium = r.chosen?.premium ?? o?.option.premium;
                  return (
                    <li key={r.opportunityId}>
                      <Link href={href(r)} className="block rounded-lg border border-border/70 bg-card p-3 text-sm shadow-sm transition-colors hover:border-primary/40">
                        <div className="truncate font-medium text-foreground">{r.client}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{r.policy}{nature(r.nature) ? `, ${nature(r.nature)!.toLowerCase()}` : ""}</div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-muted-foreground">{insurer}</span>
                          {premium ? <span className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoneyFull(premium)}</span> : null}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
                          <span className="tabular-nums">{r.version > 1 ? `v${r.version}, ` : ""}{count(r.options.length)}</span>
                          {col.key === "approved" ? <span>{r.next?.text ?? r.stageName}</span>
                            : col.key === "rejected" ? <span className="truncate">{r.rejected}</span>
                            : col.key === "won" ? r.policyNumber && <span className="truncate">{r.policyNumber}</span>
                            : col.key === "lost" ? r.lostReason && <span className="truncate">{r.lostReason}</span>
                            : r.validTill && <span className={cn("tabular-nums", (col.key === "expired" || endsSoon(r, today)) && "font-medium text-destructive")}>Until {formatDate(r.validTill)}</span>}
                          {(r.rmName ?? r.ownerName) && <span className="ml-auto truncate">{r.rmName ? `RM ${r.rmName}` : r.ownerName}</span>}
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
