"use client";

/**
 * BusinessEntriesTable — the business-entries list rendered through the generic
 * BulkTable so rows can be selected and bulk-acted (status / reassign RM /
 * delete). With showSchemes every transaction is its own row — its scheme, its
 * amount, its RTA outcome — and the date, client and status sit once beside the
 * entry's rows: a SIP stopped and a SIP started are never added up.
 */

import Link from "next/link";
import { formatDate, formatINR } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { BUSINESS_ENTRY_STATUSES } from "@/db/schema/business_entries";
import { BulkTable, type BulkColumn, type BulkAction } from "@/components/common/BulkTable";
import { Badge } from "@/components/ui/Badge";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { DeleteEntryButton } from "@/components/business-entries/DeleteEntryButton";
import { useCanDelete } from "@/components/common/CanDelete";
import { ENTRY_ROW_DELETE_FLAG } from "@/lib/business/entry-on-status";
import { ENTRY_STATUS_FLAG, ENTRY_STATUS_LABEL, offeredStatuses } from "@/lib/business/entry-options";
import { EXTRA_PREFIX } from "@/lib/list-columns/prefs";
import { RTA_STATUS_LABEL, RTA_STATUS_TONE, entryRtaStatus, rtaCountsText } from "@/lib/business/rta-status";

const STATUS_TONE: Record<string, string> = {
  draft: "bg-secondary text-muted-foreground",
  confirmed: "bg-sky-50 text-sky-700",
  emailed: "bg-emerald-50 text-emerald-700",
  cancelled: "bg-rose-50 text-rose-600",
  rejected: "bg-rose-50 text-rose-600",
  none: "bg-secondary text-muted-foreground",
};

/** Type, amount, scheme, source scheme; RTA outcome, its note and the day it counts on. */
type EntryLine = { t: string; a: string; s?: string | null; f?: string | null; r?: string | null; n?: string | null };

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
  lines?: EntryLine[] | null;
  /** The one line this table row shows (showSchemes). */
  line?: EntryLine;
  /** Lines per RTA outcome (lib/business/rta-match.ts). */
  rta: Record<string, number> | null;
};

const TXN_LABEL: Record<string, string> = {
  sip: "SIP", sip_topup: "SIP Top-Up", sip_stop: "SIP Stop", other: "Others", lumpsum: "Lumpsum", additional_purchase: "Additional Purchase",
  switch: "Switch", stp: "STP", swp: "SWP", redemption: "Redemption",
};

export function BusinessEntriesTable({ rows, rmOptions, productLabels, showLines = false, showSchemes = false, hideRm = false, order, extraLabels = {}, extraValues = {} }: {
  rows: Row[]; rmOptions: { value: string; label: string }[]; showLines?: boolean;
  /** Product type key → the firm's name for it. */
  productLabels: Record<string, string>;
  /** Each line's scheme under its type and amount. */
  showSchemes?: boolean;
  hideRm?: boolean;
  /** "Manage columns": the column keys in the person's order, added fields included. Absent: the table's own order. */
  order?: string[];
  extraLabels?: Record<string, string>;
  /** Added fields' values: entry id → field key → text. */
  extraValues?: Record<string, Record<string, string>>;
}) {
  const extraStatuses = useFirmFlag(ENTRY_STATUS_FLAG);
  const mayDelete = useCanDelete();
  const rowDelete = useFirmFlag(ENTRY_ROW_DELETE_FLAG) && mayDelete;
  const builtIn: BulkColumn<Row>[] = [
    {
      key: "date",
      header: "Date",
      thClass: "text-left py-2 font-medium",
      tdClass: "py-2.5 text-xs tabular-nums whitespace-nowrap",
      span: true,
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
      span: true,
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
    { key: "product", span: true, header: "Product", thClass: "text-left py-2 font-medium", tdClass: "py-2.5 text-xs text-muted-foreground", render: (r) => productLabels[r.productType] ?? r.productType },
    showSchemes
      ? {
          key: "schemes", header: "Transaction", thClass: "text-left py-2 font-medium", tdClass: "py-2.5 pr-3 text-xs",
          render: (r) => (r.line ? (
            <div className="max-w-sm">
              <div className="font-medium">{TXN_LABEL[r.line.t] ?? r.line.t}</div>
              {(r.line.s || r.line.f) && <div className="text-muted-foreground">{r.line.f ? `${r.line.f} → ${r.line.s ?? "—"}` : r.line.s}</div>}
            </div>
          ) : <span className="text-muted-foreground">—</span>),
        }
      : showLines
      ? {
          // Each line's type and amount, so "SIP ₹5,000 · Lumpsum ₹1,00,000" reads without opening the entry.
          key: "schemes", header: "Transactions", thClass: "text-left py-2 font-medium", tdClass: "py-2.5 text-xs",
          render: (r) => (r.lines?.length ? (
            <div className="space-y-0.5">
              {r.lines.map((l, i) => (
                <div key={i} className="whitespace-nowrap">
                  <span className="text-muted-foreground">{TXN_LABEL[l.t] ?? l.t}</span>{" "}
                  <span className="tabular-nums">{formatINR(Number(l.a))}</span>
                </div>
              ))}
            </div>
          ) : <span className="text-muted-foreground">—</span>),
        }
      : { key: "schemes", header: "Schemes", thClass: "text-right py-2 font-medium", tdClass: "py-2.5 text-right text-xs tabular-nums", render: (r) => r.lineCount },
    { key: "amount", header: "Amount", thClass: "text-right py-2 font-medium", tdClass: "py-2.5 text-right tabular-nums font-medium", render: (r) => formatINR(Number(r.line ? r.line.a : r.totalAmount)) },
    ...(hideRm ? [] : [{ key: "rm", span: true, header: "RM", thClass: "text-left py-2 font-medium pl-8", tdClass: "py-2.5 text-xs text-muted-foreground pl-8", render: (r: Row) => r.rmName ?? "—" }]),
    {
      key: "status",
      span: true,
      header: "Status",
      thClass: "text-left py-2 font-medium pr-4",
      tdClass: "py-2.5 pr-4",
      render: (r) => <span className={`chip text-2xs capitalize ${STATUS_TONE[r.status] ?? ""}`}>{ENTRY_STATUS_LABEL[r.status] ?? r.status}</span>,
    },
    {
      key: "rta",
      header: "RTA",
      thClass: "text-left py-2 font-medium pr-4",
      tdClass: "py-2.5 pr-4",
      // Only a counted entry is checked against the RTA; a draft has nothing to say yet.
      render: (r) => {
        const counted = r.status === "confirmed" || r.status === "emailed";
        const s = counted ? (r.line ? r.line.r ?? null : entryRtaStatus(r.rta)) : null;
        if (!s) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <span title={r.line ? r.line.n ?? undefined : rtaCountsText(r.rta)}>
            <Badge tone={RTA_STATUS_TONE[s]} raw>{RTA_STATUS_LABEL[s]}</Badge>
          </span>
        );
      },
    },
  ];
  const byKey = new Map(builtIn.map((c) => [c.key, { ...c, colKey: c.key }]));
  const columns: BulkColumn<Row>[] = (order ?? builtIn.map((c) => c.key)).flatMap((key) => {
    const own = byKey.get(key);
    if (own) return [own];
    if (!extraLabels[key]) return [];
    const field = key.slice(EXTRA_PREFIX.length);
    return [{
      key, colKey: key, span: true, header: extraLabels[key],
      thClass: "text-left py-2 font-medium pr-4 whitespace-nowrap", tdClass: "py-2.5 pr-4 text-xs text-muted-foreground",
      render: (r: Row) => <div className="max-w-xs line-clamp-2">{extraValues[r.id]?.[field] ?? "—"}</div>,
    }];
  });
  // Always last, whatever the person chose.
  if (rowDelete) {
    columns.push({ key: "delete", span: true, header: <span className="sr-only">Delete</span>, thClass: "sticky right-0 bg-secondary py-2", tdClass: "sticky right-0 bg-card py-1 pr-2 text-right", render: (r) => <DeleteEntryButton id={r.id} clientName={r.clientName} /> });
  }

  const actions: BulkAction[] = [
    { kind: "status", label: "Set status", options: offeredStatuses(BUSINESS_ENTRY_STATUSES, extraStatuses).map((s) => [s, ENTRY_STATUS_LABEL[s]] as [string, string]) },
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

  return (
    <BulkTable
      rows={rows}
      columns={columns}
      endpoint="/api/business-entries/bulk"
      actions={actions}
      itemLabel="entry"
      tableKey="business-entries"
      rowHref={(e) => `/dashboard/business-entries/${e.id}`}
      expandRow={showSchemes ? (e) => (e.lines?.length ? e.lines.map((line) => ({ ...e, line })) : [e]) : undefined}
    />
  );
}
