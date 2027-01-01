/**
 * The Insurance Commission page for a firm with the commission flow
 * (lib/insurance/commission): payin and payout per policy, and the report.
 * Any other firm keeps the receipts page (app/dashboard/insurance/commission).
 */
import Link from "next/link";
import { IndianRupee } from "lucide-react";
import { withTenant } from "@/db/client";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { InlineEmpty } from "@/components/common/EmptyState";
import { ModuleTabs } from "@/components/common/ModuleTabs";
import { Pager } from "@/components/common/Pager";
import { ExportButton } from "@/components/export/ExportButton";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { can } from "@/lib/auth/rbac";
import type { SessionUser } from "@/lib/auth/session";
import { istToday } from "@/lib/dates/ist-input";
import { dateRangeFilter } from "@/lib/filters/date-range";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { COMMISSION_PATH, rupees } from "@/lib/insurance/commission/core";
import {
  commissionInsurers, commissionReport, loadCommissions, parseReportBy, REPORT_BY, type CommissionParams, type CommissionTotals, type ReportRow,
} from "@/lib/insurance/commission/list";
import { insuranceTabs, parseSegment } from "@/lib/insurance/segment";
import { CommissionDialog } from "./CommissionDialog";
import { CommissionTable } from "./CommissionTable";
import { RatesDialog } from "./RatesDialog";
import { StatementDialog } from "./StatementDialog";
import { staffLine } from "@/lib/insurance/staff-line";

const PAGE_SIZE = 50;

/** This screen with some of its choices changed; the list starts from its first page. */
function hrefWith(sp: CommissionParams, change: CommissionParams): string {
  const { page: _page, ...rest } = sp;
  const q = new URLSearchParams(Object.entries({ ...rest, ...change }).filter((e): e is [string, string] => !!e[1]));
  return q.size ? `${COMMISSION_PATH}?${q}` : COMMISSION_PATH;
}

const TILES: Array<{ key: keyof CommissionTotals; label: string; kind?: string; status: string }> = [
  { key: "payinDue", label: "Payin to receive", kind: "payin", status: "pending" },
  { key: "payinReceived", label: "Payin received", kind: "payin", status: "received" },
  { key: "payoutDue", label: "Payout to pay", kind: "payout", status: "pending" },
  { key: "payoutPaid", label: "Payout paid", kind: "payout", status: "paid" },
  { key: "overdue", label: "Overdue", status: "overdue" },
];

function Pills({ items }: { items: Array<{ label: string; href: string; on: boolean }> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((p) => (
        <Link key={p.label} href={p.href} aria-current={p.on ? "true" : undefined} scroll={false}
          className={cn("rounded-lg border px-3 py-1.5 text-xs font-medium", p.on ? "border-primary/30 bg-accent text-foreground" : "bg-card text-muted-foreground hover:bg-secondary")}>
          {p.label}
        </Link>
      ))}
    </div>
  );
}

export async function CommissionFlow({ session, sp }: { session: SessionUser; sp: CommissionParams }) {
  const canWrite = can(session.roles, "insurance.write", session.permissions);
  const report = sp.view === "report", by = parseReportBy(sp.by);
  const page = Math.max(1, Math.min(10_000, Number.parseInt(sp.page ?? "1", 10) || 1));
  const { list, insurers, groups } = await withTenant(session.tenantId, async (tx) => ({
    list: await loadCommissions(tx, session, sp, page, report ? 0 : PAGE_SIZE),
    insurers: await commissionInsurers(tx, session),
    groups: report ? await commissionReport(tx, session, sp, by) : [],
  }));
  const { totals, sum, rows } = list;
  const filtered = Object.entries(sp).some(([k, v]) => !!v && !["view", "by", "page"].includes(k));
  const pick = (key: string, options: Array<[string, string]>) => options.map(([value, label]) => ({ label, href: hrefWith(sp, { [key]: value }), on: (sp[key] ?? "") === value }));

  return (
    <div className="max-w-7xl space-y-6">
      <PageHeaderCard title={<><IndianRupee className="size-6 text-muted-foreground" /> Insurance Commission</>} actions={
        <div className="flex flex-wrap items-center gap-2">
          <ExportButton module="insurance-commissions" />
          <RatesDialog />
          {canWrite && <StatementDialog />}
          {canWrite && <CommissionDialog />}
        </div>
      } />
      <ModuleTabs tabs={insuranceTabs(parseSegment(sp.segment))} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {TILES.map((t) => {
          const on = (sp.kind ?? "") === (t.kind ?? "") && sp.status === t.status;
          const alarm = t.key === "overdue" && totals.overdue > 0;
          return (
            <Link key={t.key} href={hrefWith(sp, on ? { kind: "", status: "" } : { kind: t.kind ?? "", status: t.status, view: "" })} aria-current={on ? "true" : undefined}
              className={cn("card-surface block p-4 last:col-span-2 hover:bg-secondary/50 lg:last:col-span-1", on && "border-primary/50 bg-accent")}>
              <div className="text-xs text-muted-foreground">{t.label}</div>
              <div className={cn("mt-1 text-xl font-semibold tabular-nums", alarm && "text-destructive")}>{t.key === "overdue" ? formatCount(totals.overdue) : rupees(totals[t.key])}</div>
            </Link>
          );
        })}
      </div>
      {totals.difference !== 0 && (
        <p className="text-sm text-muted-foreground">
          Received is <span className={cn("font-medium", totals.difference < 0 ? "text-destructive" : "text-foreground")}>{rupees(Math.abs(totals.difference))} {totals.difference < 0 ? "less" : "more"}</span> than expected.
        </p>
      )}

      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <Pills items={pick("view", [["", "Entries"], ["report", "Report"]])} />
        <Pills items={pick("segment", [["", "Life & General"], ["life", "Life"], ["general", "General"]])} />
        {!staffLine(session) && <Pills items={pick("line", [["", "All lines"], ["personal", "Personal Lines"], ["commercial", "Commercial Lines"]])} />}
      </div>

      <CompactFilterBar
        totalCount={sum.n}
        filters={[
          { type: "search", key: "q", placeholder: "Search client, policy no, insurer, paid to, reference…" },
          { type: "select", key: "kind", label: "Type", options: [{ value: "payin", label: "Payin" }, { value: "payout", label: "Payout" }], allLabel: "Payin & payout" },
          { type: "select", key: "status", label: "Status", options: [
            { value: "pending", label: "Pending" }, { value: "received", label: "Received" }, { value: "paid", label: "Paid" },
            { value: "overdue", label: "Overdue" }, { value: "cancelled", label: "Cancelled" },
          ] },
          ...(insurers.length ? [{ type: "select" as const, key: "insurer", label: "Insurer", options: insurers.map((v) => ({ value: v, label: v })) }] : []),
          dateRangeFilter("entry", "Entered on"),
          dateRangeFilter("due", "Due by"),
          dateRangeFilter("settled", "Received / paid on"),
        ]}
      />

      {report ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Pills items={Object.entries(REPORT_BY).map(([k, label]) => ({ label, href: hrefWith(sp, { by: k === "insurer" ? "" : k }), on: by === k }))} />
            {groups.length > 0 && <ReportExportButtons rows={groups} columns={[{ key: "label", label: REPORT_BY[by] }, ...COLS.map(([key, label]) => ({ key, label }))]} filename={`commission-by-${by}`} />}
          </div>
          {groups.length > 1 && (
            <div className="card-surface p-4">
              <ReportRowsChart rows={groups} x="label" series={[{ key: "payin", label: "Payin" }, { key: "payout", label: "Payout" }]} chronological={by === "month"} limit={by === "month" ? undefined : 12} />
            </div>
          )}
          <ReportTable by={REPORT_BY[by]} rows={groups} />
        </>
      ) : (
        <div className="card-surface">
          {rows.length === 0 ? <div className="p-5"><InlineEmpty message={filtered ? "No commission matches these filters." : "No commission recorded yet."} /></div> : (
            <>
              <CommissionTable rows={rows} today={istToday()} canWrite={canWrite} />
              <div className="flex flex-wrap gap-x-6 gap-y-1 border-t px-4 py-3 text-sm text-muted-foreground">
                <span>{formatCount(sum.n)} {sum.n === 1 ? "entry" : "entries"}</span>
                <span>Payin <strong className="font-medium text-foreground tabular-nums">{rupees(sum.payin)}</strong></span>
                <span>Payout <strong className="font-medium text-foreground tabular-nums">{rupees(sum.payout)}</strong></span>
              </div>
            </>
          )}
        </div>
      )}
      {!report && <Pager page={page} totalPages={Math.ceil(sum.n / PAGE_SIZE)} total={sum.n} pageSize={PAGE_SIZE} />}
    </div>
  );
}

const COLS: Array<[Exclude<keyof ReportRow, "key" | "label">, string]> = [
  ["entries", "Entries"], ["payin", "Payin"], ["payinReceived", "Payin received"], ["payinOutstanding", "Payin outstanding"],
  ["payout", "Payout"], ["payoutPaid", "Payout paid"], ["net", "Net commission"], ["overdue", "Overdue"],
];

function ReportTable({ by, rows }: { by: string; rows: ReportRow[] }) {
  if (!rows.length) return <div className="card-surface p-5"><InlineEmpty message="No commission to report on." /></div>;
  const show = (k: (typeof COLS)[number][0], v: number) => (k === "entries" || k === "overdue" ? formatCount(v) : rupees(Math.round(v * 100) / 100));
  return (
    <div className="card-surface overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr><th className="px-4 py-2 text-left">{by}</th>{COLS.map(([k, label]) => <th key={k} className="px-3 py-2 text-right">{label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key || "none"}>
              <td className="px-4 py-2.5 font-medium">{r.label}</td>
              {COLS.map(([k]) => <td key={k} className={cn("whitespace-nowrap px-3 py-2.5 text-right tabular-nums", k === "overdue" && r.overdue > 0 && "font-medium text-destructive")}>{show(k, r[k])}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="border-t font-medium">
          <td className="px-4 py-2.5">Total</td>
          {COLS.map(([k]) => <td key={k} className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{show(k, rows.reduce((a, r) => a + r[k], 0))}</td>)}
        </tr></tfoot>
      </table>
    </div>
  );
}
