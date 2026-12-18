import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Impact attribution — business the firm protected and generated, from the
 * outcomes recorded against clients (business_impacts).
 *
 * Period is the outcome's date (India time); RM / Branch follow the client's
 * RM and branch, and the viewer's client access applies under the data wall
 * (scope.inv). An old `?period=90` link is redirected to the matching period.
 */

import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { BadgeIndianRupee, CalendarDays, ShieldCheck, TrendingUp, Users } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { formatINR } from "@/lib/utils";
import { LIST_LIMIT, openReport, reportFilterOptions } from "@/lib/reports/access";
import { type ReportPeriodKey } from "@/lib/reports/period";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportKpi, ReportSection } from "@/components/reports/period-pages/ui";
import { filterBarPeriod, legacyPeriodRedirect, LEGACY_DAY_WINDOWS } from "@/components/reports/period-pages/period";

export const dynamic = "force-dynamic";

const BASE = "/dashboard/reports/impact-attribution";
/** The window the page always opened on. */
const DEFAULT_PERIOD: ReportPeriodKey = "last_90";

const SOURCE_LABELS: Record<string, string> = {
  workflow: "Workflow",
  campaign: "Campaign",
  next_best_action: "Next best action",
  service: "Service request",
  meeting: "Meeting",
  manual: "Manual follow-up",
};

const OUTCOME_LABELS: Record<string, string> = {
  aum_protected: "AUM protected",
  aum_generated: "AUM generated",
  sip_recovered: "SIP recovered",
  sip_started: "New SIP",
  referral_won: "Referral won",
  service_recovery: "Service recovery",
};

type SP = Record<string, string | string[] | undefined>;
type Group = { key: string; events: number; amount: string; monthly_sip: string };

const LEDGER_COLS: ReportColumn[] = [
  { key: "occurred_at", label: "Date", format: "date" },
  { key: "client", label: "Client", link: { base: "/dashboard/investors/", idKey: "__client" } },
  { key: "outcome", label: "Outcome" },
  { key: "source", label: "Source" },
  { key: "amount", label: "AUM", format: "inr" },
  { key: "monthly_sip", label: "Monthly SIP", format: "inr" },
  { key: "recorded_by", label: "Recorded by" },
  { key: "note", label: "Note" },
];
const MONTH_COLS: ReportColumn[] = [
  { key: "month", label: "Month" },
  { key: "events", label: "Outcomes", format: "number" },
  { key: "amount", label: "AUM impact", format: "inr" },
  { key: "monthly_sip", label: "Monthly SIP impact", format: "inr" },
];
const plain = (cols: ReportColumn[]) => cols.map((c) => ({ key: c.key, label: c.label }));

export default async function ImpactAttributionPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  // The page's own window used `period` too: 30 / 90 / 365 / all.
  const legacy = legacyPeriodRedirect(BASE, sp, "period", DEFAULT_PERIOD, LEGACY_DAY_WINDOWS);
  if (legacy) redirect(legacy);

  const session = await requireSession();
  requireCap(session.roles, "investor.view.all", session.permissions);

  const data = await withTenant(session.tenantId, async (tx) => {
    const ctx = await openReport(tx, session, sp, DEFAULT_PERIOD);
    const s = ctx.scope;
    const where = sql`bi.tenant_id = ${session.tenantId}::uuid
      AND ${s.inPeriod("bi.occurred_at")}
      AND ${s.inv("bi.investor_id")}`;

    const totals = (
      await tx.execute(sql`
        SELECT count(*)::int AS events,
               coalesce(sum(bi.amount), 0) AS amount,
               coalesce(sum(bi.monthly_sip_amount), 0) AS monthly_sip,
               count(DISTINCT bi.investor_id)::int AS clients
          FROM business_impacts bi
         WHERE ${where}
      `)
    ).rows[0] as { events: number; amount: string; monthly_sip: string; clients: number } | undefined;

    const group = async (col: "source_type" | "outcome") =>
      (
        await tx.execute(sql`
          SELECT bi.${sql.raw(col)} AS key, count(*)::int AS events,
                 coalesce(sum(bi.amount), 0) AS amount,
                 coalesce(sum(bi.monthly_sip_amount), 0) AS monthly_sip
            FROM business_impacts bi
           WHERE ${where}
           GROUP BY bi.${sql.raw(col)}
           ORDER BY sum(bi.amount) DESC
        `)
      ).rows as Group[];
    const bySource = await group("source_type");
    const byOutcome = await group("outcome");

    const byMonth = (
      await tx.execute(sql`
        SELECT to_char(date_trunc('month', bi.occurred_at AT TIME ZONE 'Asia/Kolkata'), 'Mon YYYY') AS month,
               count(*)::int AS events,
               coalesce(sum(bi.amount), 0) AS amount,
               coalesce(sum(bi.monthly_sip_amount), 0) AS monthly_sip
          FROM business_impacts bi
         WHERE ${where}
         GROUP BY date_trunc('month', bi.occurred_at AT TIME ZONE 'Asia/Kolkata')
         ORDER BY date_trunc('month', bi.occurred_at AT TIME ZONE 'Asia/Kolkata')
      `)
    ).rows as Array<{ month: string; events: number; amount: string; monthly_sip: string }>;

    const ledger = (
      await tx.execute(sql`
        SELECT bi.id, bi.source_type, bi.outcome, bi.amount, bi.monthly_sip_amount, bi.note, bi.occurred_at,
               bi.investor_id, i.name AS investor_name, u.name AS recorded_by
          FROM business_impacts bi
          LEFT JOIN investors i ON i.id = bi.investor_id AND i.tenant_id = bi.tenant_id
          LEFT JOIN users u ON u.id = bi.recorded_by_user_id
         WHERE ${where}
         ORDER BY bi.occurred_at DESC
         LIMIT ${s.limit}
      `)
    ).rows as Array<{
      id: string; source_type: string; outcome: string; amount: string; monthly_sip_amount: string; note: string | null;
      occurred_at: string | Date; investor_id: string | null; investor_name: string | null; recorded_by: string | null;
    }>;

    const options = await reportFilterOptions(tx, session, ctx);
    return { ctx, totals, bySource, byOutcome, byMonth, ledger, options };
  });

  const { ctx, options } = data;
  const { period, rmId, branchId } = ctx.filters;
  const total = data.totals ?? { events: 0, amount: "0", monthly_sip: "0", clients: 0 };
  const capped = data.ledger.length >= LIST_LIMIT;

  const ledgerRows = data.ledger.map((r) => ({
    __client: r.investor_id,
    occurred_at: new Date(r.occurred_at).toISOString(),
    client: r.investor_id ? r.investor_name ?? "Client" : "—",
    outcome: OUTCOME_LABELS[r.outcome] ?? r.outcome,
    source: SOURCE_LABELS[r.source_type] ?? r.source_type,
    amount: Number(r.amount) || null,
    monthly_sip: Number(r.monthly_sip_amount) || null,
    recorded_by: r.recorded_by ?? "System",
    note: r.note,
  }));
  const monthRows = data.byMonth.map((r) => ({ month: r.month, events: r.events, amount: Number(r.amount), monthly_sip: Number(r.monthly_sip) }));

  return (
    <div className="max-w-7xl space-y-6">
      <PageHeaderCard title={<><BadgeIndianRupee className="size-6 text-muted-foreground" /> Impact attribution</>} />

      <StandardReportFilterBar
        reportKey="impact-attribution"
        reportTitle="Impact Attribution"
        period={filterBarPeriod(period, DEFAULT_PERIOD)}
        rm={options.offerPeople ? rmId : undefined}
        branch={options.offerPeople ? branchId : undefined}
        people={options.people}
        branches={options.branches}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <ReportKpi icon={ShieldCheck} label="AUM impact" value={formatINR(Number(total.amount))} />
        <ReportKpi icon={TrendingUp} label="Monthly SIP impact" value={`${formatINR(Number(total.monthly_sip))}/mo`} />
        <ReportKpi icon={Users} label="Clients affected" value={String(total.clients)} />
        <ReportKpi icon={CalendarDays} label="Recorded outcomes" value={String(total.events)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Breakdown title="By source" rows={data.bySource.map((row) => ({ label: SOURCE_LABELS[row.key] ?? row.key, ...row }))} />
        <Breakdown title="By outcome" rows={data.byOutcome.map((row) => ({ label: OUTCOME_LABELS[row.key] ?? row.key, ...row }))} />
      </div>

      {monthRows.length > 1 && (
        <ReportSection
          title="By month"
          action={<ReportExportButtons rows={monthRows} columns={plain(MONTH_COLS)} filename="impact-attribution-by-month" />}
        >
          <ReportRowsChart rows={monthRows} x="month" series={[{ key: "amount", label: "AUM impact" }]} />
        </ReportSection>
      )}

      <ReportSection
        title={capped ? `Evidence ledger — latest ${LIST_LIMIT.toLocaleString("en-IN")}` : "Evidence ledger"}
        action={ledgerRows.length > 0 && <ReportExportButtons print={false} rows={ledgerRows} columns={plain(LEDGER_COLS)} filename="impact-attribution-ledger" />}
      >
        <ReportTable
          columns={LEDGER_COLS}
          rows={ledgerRows}
          emptyTitle="No outcomes recorded in this period"
          emptyDescription="Use “Record outcome” on a client profile."
        />
      </ReportSection>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ label: string; events: number; amount: string; monthly_sip: string }> }) {
  const max = Math.max(1, ...rows.map((row) => Number(row.amount) + Number(row.monthly_sip) * 12));
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="font-semibold">{title}</h2>
      <div className="mt-4 space-y-4">
        {rows.length ? (
          rows.map((row) => {
            const value = Number(row.amount) + Number(row.monthly_sip) * 12;
            return (
              <div key={row.label}>
                <div className="flex justify-between gap-3 text-sm">
                  <span className="font-medium">{row.label}</span>
                  <span className="text-muted-foreground">
                    {row.events} outcomes · {formatINR(Number(row.amount))}
                    {Number(row.monthly_sip) ? ` + ${formatINR(Number(row.monthly_sip))}/mo` : ""}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div className="h-full bg-primary" style={{ width: `${Math.max(3, (value / max) * 100)}%` }} />
                </div>
              </div>
            );
          })
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">No impact data yet.</p>
        )}
      </div>
    </section>
  );
}
