"use client";

/**
 * BusinessEntriesTable — the business-entries list rendered through the generic
 * BulkTable so rows can be selected and bulk-acted (status / reassign RM /
 * delete). Column rendering mirrors the previous server-rendered table.
 */

import Link from "next/link";
import { formatDate, formatINR } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { BUSINESS_ENTRY_STATUSES } from "@/db/schema/business_entries";
import { BulkTable, type BulkColumn, type BulkAction } from "@/components/common/BulkTable";
import { Badge } from "@/components/ui/Badge";
import { RTA_STATUS_LABEL, RTA_STATUS_TONE, entryRtaStatus, rtaCountsText } from "@/lib/business/rta-status";

const PRODUCT_LABEL: Record<string, string> = {
  mutual_fund: "Mutual Fund", pms: "PMS", aif: "AIF", sif: "SIF", bond: "Bond", ncd: "NCD", other: "Other",
};
const STATUS_TONE: Record<string, string> = {
  draft: "bg-secondary text-muted-foreground",
  confirmed: "bg-sky-50 text-sky-700",
  emailed: "bg-emerald-50 text-emerald-700",
  cancelled: "bg-rose-50 text-rose-600",
};

type Row = {
  id: string;
  clientName: string;
  investorId: string | null;
  avatarUrl: string | null;
  productType: string;
  businessDate: string | Date;
  status: string;
  totalAmount: string | number;
  rmName: string | null;
  lineCount: number;
  lines?: { t: string; a: string; s?: string | null; f?: string | null }[] | null;
  /** Lines per RTA outcome (lib/business/rta-match.ts). */
  rta: Record<string, number> | null;
};

const TXN_LABEL: Record<string, string> = {
  sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", other: "Others", lumpsum: "Lumpsum", additional_purchase: "Additional Purchase",
  switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption",
};

export function BusinessEntriesTable({ rows, rmOptions, showLines = false, showSchemes = false, hideRm = false }: {
  rows: Row[]; rmOptions: { value: string; label: string }[]; showLines?: boolean;
  /** Each line's scheme under its type and amount. */
  showSchemes?: boolean;
  hideRm?: boolean;
}) {
  const columns: BulkColumn<Row>[] = [
    {
      key: "date",
      header: "Date",
      thClass: "text-left py-2 font-medium",
      tdClass: "py-2.5 text-xs tabular-nums whitespace-nowrap",
      render: (r) => (
        <Link href={`/dashboard/business-entries/${r.id}`} className="no-underline hover:no-underline">
          {formatDate(new Date(r.businessDate))}
        </Link>
      ),
    },
    {
      key: "client",
      header: "Client",
      thClass: "text-left py-2 font-medium",
      tdClass: "py-2.5 font-medium",
      render: (r) => (
        <Link href={`/dashboard/business-entries/${r.id}`} className="flex items-center gap-2 hover:underline">
          <Avatar
            src={r.avatarUrl && r.investorId ? `/api/investors/${r.investorId}/avatar` : null}
            name={r.clientName}
            size={24}
          />
          <span className="truncate">{r.clientName}</span>
        </Link>
      ),
    },
    { key: "product", header: "Product", thClass: "text-left py-2 font-medium", tdClass: "py-2.5 text-xs text-muted-foreground", render: (r) => PRODUCT_LABEL[r.productType] ?? r.productType },
    showLines
      ? {
          // Each line's type and amount, so "SIP ₹5,000 · Lumpsum ₹1,00,000" reads without opening the entry.
          key: "schemes", header: "Transactions", thClass: "text-left py-2 font-medium", tdClass: "py-2.5 text-xs",
          render: (r) => (r.lines?.length ? (
            <div className="space-y-0.5">
              {r.lines.map((l, i) => (
                <div key={i} className={showSchemes ? "" : "whitespace-nowrap"}>
                  <span className="text-muted-foreground">{TXN_LABEL[l.t] ?? l.t}</span>{" "}
                  <span className="tabular-nums">{formatINR(Number(l.a))}</span>
                  {showSchemes && (l.s || l.f) && <div className="max-w-xs whitespace-normal">{l.f ? `${l.f} → ${l.s ?? "—"}` : l.s}</div>}
                </div>
              ))}
            </div>
          ) : <span className="text-muted-foreground">—</span>),
        }
      : { key: "schemes", header: "Schemes", thClass: "text-right py-2 font-medium", tdClass: "py-2.5 text-right text-xs tabular-nums", render: (r) => r.lineCount },
    { key: "amount", header: "Amount", thClass: "text-right py-2 font-medium", tdClass: "py-2.5 text-right tabular-nums font-medium", render: (r) => formatINR(Number(r.totalAmount)) },
    ...(hideRm ? [] : [{ key: "rm", header: "RM", thClass: "text-left py-2 font-medium pl-8", tdClass: "py-2.5 text-xs text-muted-foreground pl-8", render: (r: Row) => r.rmName ?? "—" }]),
    {
      key: "status",
      header: "Status",
      thClass: "text-left py-2 font-medium pr-4",
      tdClass: "py-2.5 pr-4",
      render: (r) => <span className={`chip text-2xs capitalize ${STATUS_TONE[r.status] ?? ""}`}>{r.status}</span>,
    },
    {
      key: "rta",
      header: "RTA",
      thClass: "text-left py-2 font-medium pr-4",
      tdClass: "py-2.5 pr-4",
      // Only a counted entry is checked against the RTA; a draft has nothing to say yet.
      render: (r) => {
        const s = r.status === "confirmed" || r.status === "emailed" ? entryRtaStatus(r.rta) : null;
        if (!s) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <span title={rtaCountsText(r.rta)}>
            <Badge tone={RTA_STATUS_TONE[s]} raw>{RTA_STATUS_LABEL[s]}</Badge>
          </span>
        );
      },
    },
  ];

  const actions: BulkAction[] = [
    { kind: "status", label: "Set status", options: BUSINESS_ENTRY_STATUSES.map((s) => [s, s[0].toUpperCase() + s.slice(1)] as [string, string]) },
    ...(rmOptions.length ? [{ kind: "assign", label: "Reassign RM", options: rmOptions } as BulkAction] : []),
    {
      kind: "delete",
      label: "Delete",
      alternative: {
        action: "cancel",
        label: "Mark cancelled",
        message: "Mark cancelled keeps the records but they stop counting as business.",
        done: "Cancelled",
      },
    },
  ];

  return <BulkTable rows={rows} columns={columns} endpoint="/api/business-entries/bulk" actions={actions} itemLabel="entry" rowHref={(e) => `/dashboard/business-entries/${e.id}`} />;
}
