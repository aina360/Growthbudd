import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * Lead Funnel & Conversion report.
 *
 * Answers the questions an MFD owner actually asks about leads:
 *   • Where do my leads come from, and which source actually CONVERTS?
 *   • Which RM converts the most — and how fast?
 *   • Where in the funnel am I losing people?
 *   • Whose follow-ups have slipped? (the silent killer)
 *
 * All figures are computed from `leads` — conversion is `converted_at`/
 * `converted_investor_id` stamped by the convert route, so "converted" here
 * means a real client was created, not just a stage label. A deleted lead
 * (lost_reason '__deleted__' — leads have no deleted_at) is never counted.
 *
 * Period, RM and Branch are the report filters (lib/reports/access): the
 * window is the lead's creation date in India time, and the viewer's lead
 * access (scope.lead) applies under the data wall — a branch head sees their
 * branch, never the firm, unless their role allows it. An old `?w=90` link
 * is redirected to the matching period.
 */

import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, Users, TrendingUp, AlertTriangle, Clock, CalendarClock, UserCheck } from "lucide-react";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { CollapsibleKpiStrip } from "@/components/investors/CollapsibleKpiStrip";
import { openReport, reportFilterOptions } from "@/lib/reports/access";
import { type ReportPeriodKey } from "@/lib/reports/period";
import { StandardReportFilterBar } from "@/components/reports/StandardReportFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportKpi, ReportSection } from "@/components/reports/period-pages/ui";
import { filterBarPeriod, legacyPeriodRedirect } from "@/components/reports/period-pages/period";

export const dynamic = "force-dynamic";

const BASE = "/dashboard/reports/lead-funnel";
/** The window the page always opened on. */
const DEFAULT_PERIOD: ReportPeriodKey = "last_90";

/** Stages that mean the lead is closed and will never convert.
 *  Rendered as an IN (...) list — a JS array bound to `= ANY($1)` does NOT
 *  arrive as a Postgres array and fails with
 *  "op ANY/ALL (array) requires array on right side". */
const DEAD = ["lost", "not_interested", "not_qualified"];
const DEAD_LIST = sql.join(
  DEAD.map((v) => sql`${v}`),
  sql`, `
);

function pct(n: number, d: number): string {
  if (!d) return "—";
  return `${((n / d) * 100).toFixed(1)}%`;
}
const rate = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
function human(s: string) {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

type SP = Record<string, string | string[] | undefined>;
type Num = number | string | null;

const SOURCE_COLS: ReportColumn[] = [
  { key: "source", label: "Source" },
  { key: "leads", label: "Leads", format: "number" },
  { key: "converted", label: "Converted", format: "number" },
  { key: "conversion", label: "Conversion %", format: "pct" },
  { key: "dead", label: "Lost", format: "number" },
  { key: "avg_days", label: "Avg days to convert", format: "number" },
];
const RM_COLS: ReportColumn[] = [
  { key: "rm", label: "RM" },
  { key: "leads", label: "Leads", format: "number" },
  { key: "converted", label: "Converted", format: "number" },
  { key: "conversion", label: "Conversion %", format: "pct" },
  { key: "dead", label: "Lost", format: "number" },
  { key: "overdue_fu", label: "Overdue follow-ups", format: "number" },
  { key: "avg_days", label: "Avg days to convert", format: "number" },
];
const STAGE_COLS: ReportColumn[] = [
  { key: "stage", label: "Stage" },
  { key: "leads", label: "Open leads", format: "number" },
  { key: "overdue_fu", label: "Of which overdue follow-up", format: "number" },
];
const plain = (cols: ReportColumn[]) => cols.map((c) => ({ key: c.key, label: c.label }));

export default async function LeadFunnelReport({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const legacy = legacyPeriodRedirect(BASE, sp, "w", DEFAULT_PERIOD);
  if (legacy) redirect(legacy);

  const session = await requireSession();
  requireCap(session.roles, "lead.view.all", session.permissions);
  await assertActiveLicense(session.tenantId, session.roles);

  const data = await withTenant(
    session.tenantId,
    async (tx) => {
      const T = session.tenantId;
      const ctx = await openReport(tx, session, sp, DEFAULT_PERIOD);
      const s = ctx.scope;
      // Every query: this firm, not deleted, created in the period, visible to the viewer (+ RM / Branch).
      const base = sql`l.tenant_id = ${T}::uuid
        AND COALESCE(l.lost_reason, '') <> '__deleted__'
        AND ${s.inPeriod("l.created_at")}
        AND ${s.lead("l.id")}`;

      // ── Headline funnel ──
      const totals = (
        await tx.execute(sql`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE l.converted_at IS NOT NULL)::int AS converted,
            COUNT(*) FILTER (WHERE l.stage IN (${DEAD_LIST}))::int AS dead,
            COUNT(*) FILTER (WHERE l.converted_at IS NULL AND NOT (l.stage IN (${DEAD_LIST})))::int AS open,
            COUNT(*) FILTER (WHERE l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at < now()
                             AND l.converted_at IS NULL AND NOT (l.stage IN (${DEAD_LIST})))::int AS overdue_fu,
            COUNT(*) FILTER (WHERE l.next_follow_up_at IS NULL
                             AND l.converted_at IS NULL AND NOT (l.stage IN (${DEAD_LIST})))::int AS no_fu,
            COUNT(*) FILTER (WHERE (l.next_follow_up_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
                             AND l.converted_at IS NULL)::int AS due_today,
            ROUND(AVG(EXTRACT(EPOCH FROM (l.converted_at - l.created_at)) / 86400)
                  FILTER (WHERE l.converted_at IS NOT NULL))::int AS avg_days_to_convert
          FROM leads l
          WHERE ${base}
        `)
      ).rows[0] as Record<string, Num> | undefined;

      // ── By source: the "where should I spend?" answer ──
      const bySource = (
        await tx.execute(sql`
          SELECT COALESCE(l.source, 'unknown') AS source,
                 COUNT(*)::int AS leads,
                 COUNT(*) FILTER (WHERE l.converted_at IS NOT NULL)::int AS converted,
                 COUNT(*) FILTER (WHERE l.stage IN (${DEAD_LIST}))::int AS dead,
                 ROUND(AVG(EXTRACT(EPOCH FROM (l.converted_at - l.created_at)) / 86400)
                       FILTER (WHERE l.converted_at IS NOT NULL))::int AS avg_days
          FROM leads l
          WHERE ${base}
          GROUP BY COALESCE(l.source, 'unknown')
          ORDER BY converted DESC, leads DESC
        `)
      ).rows as Array<Record<string, Num>>;

      // ── By RM: the "who actually closes?" answer ──
      const byRm = (
        await tx.execute(sql`
          SELECT COALESCE(u.name, 'Unassigned') AS rm,
                 COUNT(*)::int AS leads,
                 COUNT(*) FILTER (WHERE l.converted_at IS NOT NULL)::int AS converted,
                 COUNT(*) FILTER (WHERE l.stage IN (${DEAD_LIST}))::int AS dead,
                 COUNT(*) FILTER (WHERE l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at < now()
                                  AND l.converted_at IS NULL AND NOT (l.stage IN (${DEAD_LIST})))::int AS overdue_fu,
                 ROUND(AVG(EXTRACT(EPOCH FROM (l.converted_at - l.created_at)) / 86400)
                       FILTER (WHERE l.converted_at IS NOT NULL))::int AS avg_days
          FROM leads l
          LEFT JOIN users u ON u.id = l.owner_id
          WHERE ${base}
          GROUP BY COALESCE(u.name, 'Unassigned')
          ORDER BY converted DESC, leads DESC
        `)
      ).rows as Array<Record<string, Num>>;

      // ── Open pipeline by stage: where leads are sitting ──
      const byStage = (
        await tx.execute(sql`
          SELECT l.stage,
                 COUNT(*)::int AS leads,
                 COUNT(*) FILTER (WHERE l.next_follow_up_at IS NOT NULL AND l.next_follow_up_at < now())::int AS overdue_fu
          FROM leads l
          WHERE ${base} AND l.converted_at IS NULL
                AND NOT (l.stage IN (${DEAD_LIST}))
          GROUP BY l.stage
          ORDER BY leads DESC
        `)
      ).rows as Array<Record<string, Num>>;

      const options = await reportFilterOptions(tx, session, ctx);
      return { ctx, totals: totals ?? {}, bySource, byRm, byStage, options };
    },
    { userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles }
  );

  const { ctx, options } = data;
  const { period, rmId, branchId } = ctx.filters;
  const t: Record<string, Num> = data.totals;
  const n = (v: Num | undefined) => Number(v ?? 0);
  const total = n(t.total);

  const sourceRows = data.bySource.map((r) => ({
    source: human(String(r.source)),
    leads: n(r.leads),
    converted: n(r.converted),
    conversion: rate(n(r.converted), n(r.leads)),
    dead: n(r.dead),
    avg_days: r.avg_days == null ? null : n(r.avg_days),
  }));
  const rmRows = data.byRm.map((r) => ({
    rm: String(r.rm),
    leads: n(r.leads),
    converted: n(r.converted),
    conversion: rate(n(r.converted), n(r.leads)),
    dead: n(r.dead),
    overdue_fu: n(r.overdue_fu),
    avg_days: r.avg_days == null ? null : n(r.avg_days),
  }));
  const stageRows = data.byStage.map((r) => ({ stage: human(String(r.stage)), leads: n(r.leads), overdue_fu: n(r.overdue_fu) }));

  // Drill-downs open the Leads list on the same window, owner and branch.
  const leadsHref = (extra: Record<string, string>) => {
    const q = new URLSearchParams(extra);
    if (!period.unbounded) {
      q.set("created_from", period.from);
      q.set("created_to", period.to);
    }
    if (rmId) q.set("owner", rmId);
    if (branchId) q.set("branch", branchId);
    const qs = q.toString();
    return qs ? `/dashboard/leads?${qs}` : "/dashboard/leads";
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <Link href="/dashboard/reports" className="text-sm text-muted-foreground hover:underline flex items-center gap-1 print:hidden">
        <ChevronLeft className="size-4" /> Back to reports
      </Link>

      <PageHeaderCard title={<>Lead Funnel &amp; Conversion</>} />

      <StandardReportFilterBar
        reportKey="lead_funnel"
        reportTitle="Lead Funnel & Conversion"
        period={filterBarPeriod(period, DEFAULT_PERIOD)}
        rm={options.offerPeople ? rmId : undefined}
        branch={options.offerPeople ? branchId : undefined}
        people={options.people}
        branches={options.branches}
      />

      <CollapsibleKpiStrip storageKey="lead-funnel-kpi" title="Summary">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <ReportKpi label="Leads in period" value={total.toLocaleString("en-IN")} icon={Users} />
          <ReportKpi label="Converted to clients" value={`${n(t.converted)} · ${pct(n(t.converted), total)}`} icon={UserCheck} tone="good" />
          <ReportKpi label="Still open" value={String(n(t.open))} icon={TrendingUp} />
          <ReportKpi label="Avg days to convert" value={t.avg_days_to_convert != null ? `${t.avg_days_to_convert}d` : "—"} icon={Clock} />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
          <ReportKpi label="Follow-up OVERDUE" value={String(n(t.overdue_fu))} icon={AlertTriangle} tone={n(t.overdue_fu) > 0 ? "bad" : "muted"} href={leadsHref({ followup_overdue: "1" })} />
          <ReportKpi label="No follow-up date set" value={String(n(t.no_fu))} icon={CalendarClock} tone={n(t.no_fu) > 0 ? "warn" : "muted"} href={leadsHref({})} />
          <ReportKpi label="Due today" value={String(n(t.due_today))} icon={CalendarClock} href={leadsHref({ followup_today: "1" })} />
          <ReportKpi label="Lost / not interested" value={String(n(t.dead))} icon={TrendingUp} tone="muted" />
        </div>
      </CollapsibleKpiStrip>

      <ReportSection
        title="By source — where your clients actually come from"
        action={sourceRows.length > 0 && <ReportExportButtons rows={sourceRows} columns={plain(SOURCE_COLS)} filename="lead-funnel-by-source" />}
      >
        <div className="space-y-4">
          <ReportRowsChart
            rows={sourceRows}
            x="source"
            series={[
              { key: "leads", label: "Leads" },
              { key: "converted", label: "Converted" },
            ]}
            limit={12}
          />
          <ReportTable columns={SOURCE_COLS} rows={sourceRows} emptyTitle="No leads in this period" />
        </div>
      </ReportSection>

      <ReportSection
        title="By RM — who converts, and who is sitting on overdue follow-ups"
        action={rmRows.length > 0 && <ReportExportButtons print={false} rows={rmRows} columns={plain(RM_COLS)} filename="lead-funnel-by-rm" />}
      >
        <ReportTable columns={RM_COLS} rows={rmRows} emptyTitle="No leads in this period" />
      </ReportSection>

      <ReportSection
        title="Open pipeline by stage — where leads are stuck"
        action={stageRows.length > 0 && <ReportExportButtons print={false} rows={stageRows} columns={plain(STAGE_COLS)} filename="lead-funnel-by-stage" />}
      >
        <div className="space-y-4">
          <ReportRowsChart rows={stageRows} x="stage" series={[{ key: "leads", label: "Open leads" }]} />
          <ReportTable columns={STAGE_COLS} rows={stageRows} emptyTitle="No open leads" />
        </div>
      </ReportSection>

      <p className="text-2xs text-muted-foreground">
        &ldquo;Converted&rdquo; counts leads where a client record was actually created (not just a stage rename).
        Avg days = time from lead created to client created.
      </p>
    </div>
  );
}
