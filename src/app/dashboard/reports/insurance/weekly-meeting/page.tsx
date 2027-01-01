import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { indiaToday } from "@/lib/dashboards/system/period";
import { registerSeesAll } from "@/lib/insurance/register-access";
import { LINE_LABEL, type Line } from "@/lib/insurance/book";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { SetWeekTargets, WeeklyDates } from "@/components/reports/insurance/WeeklyControls";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/button-class";
import { firmReports } from "@/lib/reports/insurance/engine";
import { addDays, CLAIM_GROUPS, daysIn, loadWeeklyBusiness, loadWeeklyClaims, mondayOf, weeklyRange } from "@/lib/reports/insurance/weekly";
import { staffLine } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const LINES: Line[] = ["personal", "commercial"];
const CLAIM_COLUMNS: ReportColumn[] = [
  { key: "no", label: "Claim no", link: { base: "/dashboard/insurance-claims/", idKey: "id" } },
  { key: "client", label: "Client" },
  { key: "type", label: "Policy type" },
  { key: "insurer", label: "Insurer" },
  { key: "claimed", label: "Claim amount", format: "inr" },
  { key: "settled", label: "Settled amount", format: "inr" },
  { key: "status", label: "Status" },
  { key: "on", label: "Date", format: "date" },
];

/** The sheets of the weekly insurance meeting: business against target, and claims, for one line. */
export default async function WeeklyMeetingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  const { opensPage, exports } = await firmReports(session);
  if (!opensPage("weekly-meeting")) notFound();
  const sp = await searchParams;
  const own = staffLine(session);
  const line: Line = own ?? (sp.line === "commercial" ? "commercial" : "personal");
  const { from, to } = weeklyRange(sp, indiaToday());
  const seesClaims = can(session.roles, "insurance.claims.view", session.permissions);
  const { sheet, claims } = await withTenant(session.tenantId, async (tx) => ({
    sheet: await loadWeeklyBusiness(tx, session, line, from, to),
    claims: seesClaims ? await loadWeeklyClaims(tx, session, line, from, to) : null,
  }));

  // Targets are the firm's, so they mean nothing against one person's own business.
  const everyone = registerSeesAll(session), days = daysIn(from, to), oneWeek = days === 7 && mondayOf(from) === from;
  const ownSiso = sheet.rows.some((r) => r.group === "siso");
  const records = (group: string, nature: string) =>
    `${nature === "new" ? "new-business" : "renewal-business"}?by=product&is=${group}&line=${line}&period=custom&from=${from}&to=${to}`;
  const rows = [
    ...sheet.rows.map((r) => ({
      label: r.label, target: r.target, actual: r.actual, policies: r.policies, gap: r.gap, note: r.due ? "Renewals due" : null,
      // SISO is counted apart from ULIP here only, so neither figure has a list of its own to open.
      open: r.policies > 0 && (r.nature === "new" || r.nature === "renewal") && r.group !== "siso" && !(ownSiso && r.group === "ulip") ? records(r.group, r.nature) : null,
    })),
    ...(["new", "renewal", "all"] as const).map((k) => ({ label: { new: "Total new", renewal: "Total renewal", all: "Total" }[k], ...sheet.totals[k], note: null, open: null })),
  ];
  const columns: ReportColumn[] = [
    { key: "label", label: "Business" },
    ...(everyone ? [{ key: "target", label: "Target", format: "inr" } as ReportColumn] : []),
    ...(everyone && rows.some((r) => r.note) ? [{ key: "note", label: "Target from" } as ReportColumn] : []),
    { key: "actual", label: "Actual", format: "inr", link: { base: "/dashboard/reports/insurance/", idKey: "open" } },
    { key: "policies", label: "Policies", format: "number" },
    ...(everyone ? [{ key: "gap", label: "Shortfall or surplus", format: "inr" } as ReportColumn] : []),
  ];
  const go = (l: Line, a: string, b: string) => `?line=${l}&from=${a}&to=${b}`;
  const cols = (list: ReportColumn[]) => list.map((c) => ({ key: c.key, label: c.label }));

  return (
    <div className="space-y-5 max-w-7xl">
      <Link href="/dashboard/reports/insurance" className="flex items-center gap-1 text-sm text-muted-foreground hover:underline print:hidden">
        <ChevronLeft className="size-4" /> Insurance Reports
      </Link>
      <PageHeaderCard
        title="Weekly meeting"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href={go(line, addDays(from, -days), addDays(to, -days))} className={buttonClass("secondary", "sm")} aria-label="Previous"><ChevronLeft className="size-4" /></Link>
            <WeeklyDates line={line} from={from} to={to} />
            <Link href={go(line, addDays(from, days), addDays(to, days))} className={buttonClass("secondary", "sm")} aria-label="Next"><ChevronRight className="size-4" /></Link>
          </div>
        }
      />
      <nav className="flex gap-2 print:hidden" aria-label="Line of business">
        {LINES.filter((l) => !own || l === own).map((l) => (
          <Link key={l} href={go(l, from, to)} aria-current={l === line ? "page" : undefined} className={buttonClass(l === line ? "primary" : "secondary", "sm")}>{LINE_LABEL[l]}</Link>
        ))}
      </nav>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{LINE_LABEL[line]} business</h2>
          <div className="flex flex-wrap items-center gap-2">
            {everyone && oneWeek && can(session.roles, "settings.dashboard", session.permissions) && (
              <SetWeekTargets key={`${line}${from}`} weekStart={from} rows={sheet.rows.map(({ key, label, target, due }) => ({ key, label, target, due }))} />
            )}
            {exports && <ReportExportButtons rows={rows} columns={cols(columns)} filename={`weekly-business-${line}-${from}`} />}
          </div>
        </div>
        <div className="rounded-lg border bg-card"><ReportTable columns={columns} rows={rows} sortable={false} maxHeightClass="" /></div>
      </section>

      {claims && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{LINE_LABEL[line]} claims</h2>
              <Badge raw>{`Total ${claims.length}`}</Badge>
              {CLAIM_GROUPS.map((g) => ({ ...g, n: claims.filter((c) => c.group === g.key).length })).filter((g) => g.n > 0).map((g) => (
                <Badge key={g.key} raw tone={g.key === "settled" ? "success" : g.key === "court" || g.key === "rejected" ? "danger" : "neutral"}>{`${g.label} ${g.n}`}</Badge>
              ))}
            </div>
            {exports && <ReportExportButtons rows={claims} columns={cols(CLAIM_COLUMNS)} filename={`weekly-claims-${line}-${from}`} />}
          </div>
          <div className="rounded-lg border bg-card">
            <ReportTable columns={CLAIM_COLUMNS} rows={claims} emptyTitle="No open claims" emptyDescription="None closed in these days either." />
          </div>
        </section>
      )}
    </div>
  );
}
