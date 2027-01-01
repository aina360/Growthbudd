import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportRowsChart } from "@/components/reports/ReportRowsChart";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { formatReportCell } from "@/components/reports/report-cell";
import { InsuranceReportFilters } from "@/components/reports/insurance/InsuranceReportFilters";
import { LIST_LIMIT } from "@/lib/reports/access";
import { registerSeesAll } from "@/lib/insurance/register-access";
import { LINE_LABEL } from "@/lib/insurance/book";
import { firmReports, mayOpen, readInsQuery, runEarlier, runInsuranceRecords, runInsuranceReport } from "@/lib/reports/insurance/engine";
import { AHEAD_PERIODS, COMPARE, looksAhead, PAST_PERIODS, periodName } from "@/lib/reports/insurance/period";
import type { RecordKind } from "@/lib/reports/insurance/specs";
import { staffLine } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const HOME = "/dashboard/reports/insurance";
const RECORD_PAGE: Record<RecordKind, string> = {
  policy: "/dashboard/insurance/",
  claim: "/dashboard/insurance-claims/",
  client: "/dashboard/investors/",
  lead: "/dashboard/leads/",
  opportunity: "/dashboard/opportunities/",
  meeting: "/dashboard/review-meetings/",
  task: "/dashboard/tasks/",
};
const FILTERS = ["by", "period", "from", "to", "rm", "branch", "line", "compare"] as const;

type SP = Record<string, string | string[] | undefined>;
type Option = { value: string; label: string };

/** One insurance report: its groups with totals and a chart, or the records behind one figure. */
export default async function InsuranceReportPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<SP> }) {
  const { key } = await params;
  const sp = await searchParams;
  const session = await requireSession();
  const q = readInsQuery(key, sp);
  const href = q && mayOpen(session, q.report) ? (await firmReports(session))(key, q.report) : null;
  if (!q || !href) notFound();
  if (q.report.elsewhere?.href === href) redirect(href);
  const r = q.report;
  const opened = q.is !== null || sp.records === "1";
  const everyone = registerSeesAll(session);

  const data = await withTenant(session.tenantId, async (tx) => ({
    summary: opened ? null : await runInsuranceReport(tx, session, q),
    earlier: opened ? null : await runEarlier(tx, session, q),
    records: opened ? await runInsuranceRecords(tx, session, q) : null,
    people: everyone
      ? ((await tx.execute(sql`
          SELECT id AS value, name AS label FROM users
           WHERE tenant_id = ${session.tenantId}::uuid AND status IN ('active', 'invited') AND roles && ARRAY['insurance_team', 'rm', 'branch_head', 'owner']::text[]
           ORDER BY ('insurance_team' = ANY(roles)) DESC, name`)).rows as Option[])
      : [],
    branches: everyone && r.branch
      ? ((await tx.execute(sql`SELECT id AS value, name AS label FROM branches WHERE tenant_id = ${session.tenantId}::uuid ORDER BY name`)).rows as Option[])
      : [],
  }));

  const kept = new URLSearchParams();
  for (const f of FILTERS) {
    const v = sp[f];
    if (typeof v === "string" && v) kept.set(f, v);
  }
  const here = `${HOME}/${key}${kept.size ? `?${kept}` : ""}`;
  const into = `${HOME}/${key}?${kept.size ? `${kept}&` : ""}`;
  const metric = r.metrics.find((m) => m.key === q.only);
  const dim = r.dims[q.by];

  // A figure with records behind it opens them.
  const groups = (data.summary?.groups ?? []).map((g) => ({
    ...g,
    __all: encodeURIComponent(g.value),
    ...Object.fromEntries(
      r.metrics.filter((m) => m.only && Number(g[m.key]) > 0).map((m) => [`__${m.key}`, `${encodeURIComponent(g.value)}&only=${m.key}`]),
    ),
  }));
  const groupColumns: ReportColumn[] = [
    { key: "label", label: dim.label, link: { base: `${into}is=`, idKey: "__all" } },
    ...r.metrics.map((m): ReportColumn => ({
      key: m.key, label: m.label, format: m.format,
      link: m.only ? { base: `${into}is=`, idKey: `__${m.key}` } : undefined,
    })),
  ];
  const recordColumns: ReportColumn[] = r.records.map((f) => ({
    key: f.key, label: f.label, format: f.format,
    link: f.opens ? { base: RECORD_PAGE[f.opens], idKey: `__${f.opens}` } : undefined,
  }));
  const columns = opened ? recordColumns : groupColumns;
  const rows = JSON.parse(JSON.stringify(data.records?.rows ?? groups)) as Record<string, unknown>[];
  const openedAs = [data.records?.label, metric?.label].filter(Boolean).join(" · ");
  const totals = data.summary?.totals ?? {}, earlier = data.earlier;
  /** What the figure was in the earlier period, and how much it moved. */
  const was = (m: { key: string; format: ReportColumn["format"] }) => {
    if (!earlier) return null;
    const then = earlier.totals[m.key], a = Number(totals[m.key]), b = Number(then);
    const moved = then != null && totals[m.key] != null && b !== 0 && m.format !== "pct" ? Math.round(((a - b) / b) * 100) : null;
    return <div className="mt-1 text-xs text-muted-foreground tabular-nums">was {formatReportCell(then, m.format)}{moved !== null && ` (${moved > 0 ? "+" : ""}${moved}%)`}</div>;
  };

  return (
    <div className="space-y-5 max-w-7xl">
      <Link href={opened ? here : HOME} className="flex items-center gap-1 text-sm text-muted-foreground hover:underline print:hidden">
        <ChevronLeft className="size-4" /> {opened ? `Back to ${r.title}` : "Insurance Reports"}
      </Link>

      <PageHeaderCard
        title={<>{r.title}{openedAs && <span className="font-normal text-muted-foreground"> · {openedAs}</span>}</>}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {rows.length >= LIST_LIMIT ? `First ${LIST_LIMIT.toLocaleString("en-IN")} rows` : `${rows.length.toLocaleString("en-IN")} rows`}
            </span>
            <ReportExportButtons rows={rows} columns={columns.map((c) => ({ key: c.key, label: c.label }))} filename={`insurance-${key}`} />
          </div>
        }
      />

      <InsuranceReportFilters
        period={{ key: q.period.key, from: q.period.from, to: q.period.to, label: `${r.dateLabel}: ${q.period.label}${earlier ? `, compared with ${earlier.label}` : ""}` }}
        periods={(looksAhead(r.period) ? AHEAD_PERIODS : PAST_PERIODS).map((k) => ({ value: k, label: periodName(k) }))}
        narrowed={["period", "rm", "branch", "line", "compare"].some((f) => !!sp[f])}
        picks={[
          { name: "by", label: "Group by", value: q.by, options: Object.entries(r.dims).map(([value, d]) => ({ value, label: d.label })) },
          ...(r.line && !staffLine(session)
            ? [{ name: "line", label: "Lines", value: q.line ?? "", blank: "All lines", options: [{ value: "personal", label: LINE_LABEL.personal }, { value: "commercial", label: LINE_LABEL.commercial }] }]
            : []),
          ...(data.people.length > 1 ? [{ name: "rm", label: "Team member", value: q.ownerId ?? "", blank: "Everyone", options: data.people }] : []),
          ...(data.branches.length > 1 ? [{ name: "branch", label: "Branch", value: q.branchId ?? "", blank: "All branches", options: data.branches }] : []),
          ...(q.period.unbounded ? [] : [{ name: "compare", label: "Compare with", value: q.compare ?? "", blank: "Nothing", options: Object.entries(COMPARE).map(([value, label]) => ({ value, label })) }]),
        ]}
      />

      {data.summary && groups.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {r.metrics.filter((m) => m.key !== "share").map((m) => {
              const tile = (
                <>
                  <div className="text-xs text-muted-foreground">{m.label}</div>
                  <div className="mt-1 font-semibold tabular-nums xl:text-lg">{formatReportCell(totals[m.key], m.format)}</div>
                  {was(m)}
                </>
              );
              return m.only && Number(totals[m.key]) > 0 ? (
                <Link key={m.key} href={`${into}records=1&only=${m.key}`} className="card-surface p-3 hover:border-primary">{tile}</Link>
              ) : (
                <div key={m.key} className="card-surface p-3">{tile}</div>
              );
            })}
          </div>
          <ReportRowsChart
            rows={rows}
            x="label"
            type="bar"
            chronological={dim.time}
            limit={dim.time ? undefined : 12}
            series={r.chart.map((k) => ({ key: k, label: r.metrics.find((m) => m.key === k)?.label ?? k }))}
          />
        </>
      )}

      <div className="rounded-lg border bg-card">
        <ReportTable columns={columns} rows={rows} />
      </div>
    </div>
  );
}
