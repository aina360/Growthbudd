import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight, Target } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { indiaToday } from "@/lib/dashboards/system/period";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { buttonClass } from "@/components/ui/button-class";
import { seesInsuranceReports } from "@/lib/reports/insurance/engine";
import { monthOf, shiftMonth } from "@/lib/reports/insurance/period";
import { monthName } from "@/lib/reports/insurance/specs";
import { formatINR } from "@/lib/utils";
import { loadInsuranceTargets } from "@/lib/reports/insurance/targets";

export const dynamic = "force-dynamic";

const HERE = "/dashboard/reports/insurance/targets";
const COLUMNS: ReportColumn[] = [
  { key: "name", label: "Team member" },
  { key: "monthTarget", label: "Month target", format: "inr" },
  { key: "monthDone", label: "Booked", format: "inr" },
  { key: "monthPct", label: "Month %", format: "pct" },
  { key: "policies", label: "Policies", format: "number" },
  { key: "yearTarget", label: "Year target", format: "inr" },
  { key: "yearDone", label: "Booked this FY", format: "inr" },
  { key: "yearPct", label: "Year %", format: "pct" },
];

/** Each person's insurance target and the premium booked against it. */
export default async function InsuranceTargetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  if (!seesInsuranceReports(session)) notFound();
  const month = monthOf((await searchParams).month, indiaToday());
  const rows = await withTenant(session.tenantId, (tx) => loadInsuranceTargets(tx, session, month));
  const total = (k: "monthDone" | "yearDone" | "policies" | "monthTarget") => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  const setsTargets = session.roles.includes("owner");
  return (
    <div className="space-y-5 max-w-7xl">
      <Link href="/dashboard/reports/insurance" className="flex items-center gap-1 text-sm text-muted-foreground hover:underline print:hidden">
        <ChevronLeft className="size-4" /> Insurance Reports
      </Link>
      <PageHeaderCard
        title="Targets"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`${HERE}?month=${shiftMonth(month, -1)}`} className={buttonClass("secondary", "sm")} aria-label="Previous month"><ChevronLeft className="size-4" /></Link>
            <span className="min-w-24 text-center text-sm font-medium">{monthName(month)}</span>
            <Link href={`${HERE}?month=${shiftMonth(month, 1)}`} className={buttonClass("secondary", "sm")} aria-label="Next month"><ChevronRight className="size-4" /></Link>
            {setsTargets && <Link href="/dashboard/settings/targets" className={buttonClass("secondary", "sm")}><Target className="size-4" /> Set targets</Link>}
            <ReportExportButtons rows={rows} columns={COLUMNS.map((c) => ({ key: c.key, label: c.label }))} filename={`insurance-targets-${month}`} />
          </div>
        }
      />
      <p className="text-sm text-muted-foreground">
        {total("policies").toLocaleString("en-IN")} policies · {formatINR(total("monthDone"))} booked{total("monthTarget") > 0 && <> of {formatINR(total("monthTarget"))}</>} · {formatINR(total("yearDone"))} this FY
      </p>
      <div className="rounded-lg border bg-card"><ReportTable columns={COLUMNS} rows={rows} /></div>
    </div>
  );
}
