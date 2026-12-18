import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * SIP Expiry — the renewal worklist.
 *
 * The daily scanner already fires `sip.expiring` at 30/15/7 days, but a
 * notification is a nudge, not a list you can work. This is the list: every
 * active SIP reaching the end of its term, ordered by how soon, with lifetime
 * progress (35 of 36 done) and the bounce history that decides whether "renew"
 * is even the right conversation.
 *
 * Rows and KPIs follow the viewer's client access + the RM / Branch filter
 * (RLS on sips isolates only the firm), and the KPIs are true counts.
 */

import Link from "next/link";
import { CalendarClock, AlertTriangle } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadSipExpiry, loadSipExpirySummary } from "@/lib/finance/sip-lifecycle";
import { LIST_LIMIT } from "@/lib/reports/access";
import { formatDate } from "@/lib/format";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { openWorklist } from "@/components/reports/worklist/scope";
import { WorklistFilterBar } from "@/components/reports/worklist/WorklistFilterBar";
import { WorklistTable, type WorklistColumn, type WorklistRow } from "@/components/reports/worklist/WorklistTable";
import { countLabel } from "@/components/reports/worklist/sort";

export const dynamic = "force-dynamic";

const inr = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`;

const fmtDate = (v: string | null) => {
  if (!v) return "—";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "—" : formatDate(d);
};

const WINDOWS = [30, 60, 90, 180] as const;

const COLUMNS: WorklistColumn[] = [
  { key: "client", label: "Client" },
  { key: "scheme", label: "Scheme" },
  { key: "amount", label: "Amount", align: "right" },
  { key: "progress", label: "Progress", firstDir: "desc" },
  { key: "ends", label: "Ends", align: "right", firstDir: "asc" },
  { key: "rm", label: "RM" },
];

const EXPORT_COLUMNS = [
  { key: "client", label: "Client" },
  { key: "pan", label: "PAN" },
  { key: "folio", label: "Folio" },
  { key: "scheme", label: "Scheme" },
  { key: "amc", label: "AMC" },
  { key: "frequency", label: "Frequency" },
  { key: "amount", label: "Amount" },
  { key: "completed", label: "Instalments done" },
  { key: "total", label: "Instalments in term" },
  { key: "bounced", label: "Bounced" },
  { key: "endDate", label: "End date" },
  { key: "daysToExpiry", label: "Days to expiry" },
  { key: "rm", label: "RM" },
];

export default async function SipExpiryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const sp = await searchParams;
  const raw = Number(Array.isArray(sp.days) ? sp.days[0] : sp.days);
  const days = (WINDOWS as readonly number[]).includes(raw) ? raw : 90;

  const { rows, summary, wl, options } = await withTenant(
    session.tenantId,
    async (tx) => {
      const wl = await openWorklist(tx, session, sp);
      const scope = wl.inv("s.investor_id");
      const rows = await loadSipExpiry(tx, days, { scope, limit: LIST_LIMIT });
      const summary = await loadSipExpirySummary(tx, { scope, withinDays: days });
      return { rows, summary, wl, options: await wl.filterOptions() };
    },
    { userId: session.userId, branchId: session.branchId, roles: session.roles }
  );

  const capped = rows.length < summary.inWindow;
  const windowHref = (d: number) => {
    const p = new URLSearchParams();
    p.set("days", String(d));
    if (wl.filters.rmId) p.set("rm", wl.filters.rmId);
    if (wl.filters.branchId) p.set("branch", wl.filters.branchId);
    return `/dashboard/reports/sip-expiry?${p.toString()}`;
  };

  const tableRows: WorklistRow[] = rows.map((r) => {
    const overdue = r.daysToExpiry != null && r.daysToExpiry < 0;
    const urgent = r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= 30;
    const pct =
      r.totalInstallments && r.totalInstallments > 0
        ? Math.min(100, Math.round((r.completedInstallments / r.totalInstallments) * 100))
        : null;
    return {
      id: r.sipId,
      sort: {
        client: r.investorName,
        scheme: r.schemeName,
        amount: r.amount,
        progress: pct,
        ends: r.daysToExpiry,
        rm: r.rmName,
      },
      cells: {
        client: (
          <>
            <Link href={`/dashboard/investors/${r.investorId}`} className="font-medium hover:underline">
              {r.investorName}
            </Link>
            <div className="text-2xs text-muted-foreground tabular-nums">{[r.pan, r.folioNumber].filter(Boolean).join(" · ") || "—"}</div>
          </>
        ),
        scheme: (
          <>
            <div className="text-xs">{r.schemeName ?? "—"}</div>
            <div className="text-2xs text-muted-foreground">
              {r.amcName ?? "—"} · {r.frequency}
              {r.bouncedCount > 0 && <span className="ml-1.5 text-destructive">· {r.bouncedCount} bounced</span>}
            </div>
          </>
        ),
        amount: <span className="font-medium">{inr(r.amount)}</span>,
        progress:
          r.totalInstallments == null ? (
            <span className="text-xs text-muted-foreground">—</span>
          ) : (
            <div className="w-32">
              <div className="text-2xs tabular-nums mb-1">
                {r.completedInstallments} of {r.totalInstallments}
                {r.pendingInstallments != null && r.pendingInstallments > 0 && (
                  <span className="text-muted-foreground"> · {r.pendingInstallments} left</span>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                <div className={`h-full rounded-full ${pct != null && pct >= 95 ? "bg-success" : "bg-primary"}`} style={{ width: `${pct ?? 0}%` }} />
              </div>
            </div>
          ),
        ends: (
          <div className="whitespace-nowrap">
            <div className="tabular-nums text-xs">{fmtDate(r.endDate)}</div>
            <span
              className={`chip text-2xs ${
                overdue ? "bg-destructive/10 text-destructive" : urgent ? "bg-warning/10 text-warning" : "bg-secondary text-muted-foreground"
              }`}
            >
              {overdue ? `${Math.abs(r.daysToExpiry!)}d overdue` : r.daysToExpiry != null ? `in ${r.daysToExpiry}d` : "—"}
            </span>
          </div>
        ),
        rm: <span className="text-xs text-muted-foreground">{r.rmName ?? "—"}</span>,
      },
    };
  });

  const exportRows = rows.map((r) => ({
    client: r.investorName,
    pan: r.pan,
    folio: r.folioNumber,
    scheme: r.schemeName,
    amc: r.amcName,
    frequency: r.frequency,
    amount: r.amount,
    completed: r.completedInstallments,
    total: r.totalInstallments,
    bounced: r.bouncedCount,
    endDate: r.endDate,
    daysToExpiry: r.daysToExpiry,
    rm: r.rmName,
  }));

  return (
    <div className="space-y-5 max-w-6xl">
      <PageHeaderCard
        title={<><CalendarClock className="size-6 text-muted-foreground" /> SIP Expiry</>}
        actions={<ReportExportButtons rows={exportRows} columns={EXPORT_COLUMNS} filename={`sip-expiry-${days}d`} />}
      />

      <WorklistFilterBar
        reportKey="sip_expiry"
        reportTitle="SIP Expiry"
        options={options}
        rmId={wl.filters.rmId}
        branchId={wl.filters.branchId}
        savable={!sp.days}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Expiring in 30 days" value={String(summary.expiring30)} sub={inr(summary.amount30) + "/mo at risk"} tone="danger" />
        <Kpi label="Expiring in 90 days" value={String(summary.expiring90)} sub={inr(summary.amount90) + "/mo at risk"} tone="warning" />
        <Kpi label="Past end date" value={String(summary.overdue)} sub="still marked active" tone={summary.overdue > 0 ? "danger" : undefined} />
        <Kpi label="In this view" value={String(summary.inWindow)} sub={`next ${days} days · ${inr(summary.amountInWindow)}/mo`} />
      </div>

      {summary.overdue > 0 && (
        <div className="rounded-lg border border-warning/50 bg-warning/5 px-4 py-3 text-xs flex gap-2">
          <AlertTriangle className="size-4 shrink-0 mt-0.5 text-warning" />
          <span>
            <strong>{summary.overdue}</strong> SIP{summary.overdue === 1 ? " is" : "s are"} past their end date but still
            marked active, so they are still counted in the SIP book. The nightly pass closes these after a 7-day grace
            window — anything older than that ended before the pass existed.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-secondary/40 p-0.5 gap-0.5 text-xs">
          {WINDOWS.map((d) => (
            <Link
              key={d}
              href={windowHref(d)}
              aria-current={d === days ? "true" : undefined}
              className={`px-3 py-1.5 rounded-md font-medium transition ${d === days ? "bg-card shadow-sm" : "text-muted-foreground hover:bg-secondary"}`}
            >
              {d} days
            </Link>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">{countLabel(rows.length, summary.inWindow, "SIP")}</span>
      </div>

      {capped && (
        <p className="text-sm text-muted-foreground">
          Showing the first {LIST_LIMIT.toLocaleString("en-IN")} by end date. Narrow the window or the filters to see the rest.
        </p>
      )}

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <WorklistTable
          columns={COLUMNS}
          rows={tableRows}
          empty={
            <div className="p-12 text-center text-sm text-muted-foreground">
              <CalendarClock className="size-8 mx-auto text-muted-foreground/40" />
              <div className="mt-2 font-medium">No SIPs expiring in the next {days} days.</div>
              <p className="mt-1 text-xs">Only SIPs with an end date appear here — open-ended SIPs never expire.</p>
            </div>
          }
        />
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" | "warning" }) {
  const color = tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : "";
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 text-2xs text-muted-foreground">{sub}</div>}
    </div>
  );
}
