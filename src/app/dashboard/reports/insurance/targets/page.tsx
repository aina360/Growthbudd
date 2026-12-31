import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { indiaToday } from "@/lib/dashboards/system/period";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportExportButtons } from "@/components/reports/ReportExportButtons";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { SetMonthTargets } from "@/components/reports/insurance/MonthTargets";
import { buttonClass } from "@/components/ui/button-class";
import { registerSeesAll } from "@/lib/insurance/register-access";
import { firmReports } from "@/lib/reports/insurance/engine";
import { monthOf, shiftMonth } from "@/lib/reports/insurance/period";
import { monthName } from "@/lib/reports/insurance/specs";
import { formatINR } from "@/lib/utils";
import { loadInsuranceTargets, loadMonthTargets } from "@/lib/reports/insurance/targets";

export const dynamic = "force-dynamic";

const HERE = "/dashboard/reports/insurance/targets";
const COLUMNS: ReportColumn[] = [
  { key: "name", label: "Team member" },
  { key: "monthTarget", label: "Premium target", format: "inr" },
  { key: "monthDone", label: "Booked", format: "inr" },
  { key: "monthPct", label: "Premium %", format: "pct" },
  { key: "policyTarget", label: "Policies target", format: "number" },
  { key: "policies", label: "Policies", format: "number" },
  { key: "policyPct", label: "Policies %", format: "pct" },
  { key: "yearTarget", label: "Year target", format: "inr" },
  { key: "yearDone", label: "Booked this FY", format: "inr" },
  { key: "yearPct", label: "Year %", format: "pct" },
];

/** Each person's insurance targets for a month and the year, and what they booked against them. */
export default async function InsuranceTargetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  const { opensPage, exports } = await firmReports(session);
  if (!opensPage("targets")) notFound();
  const month = monthOf((await searchParams).month, indiaToday());
  // Whoever sets targets sees everyone's, so a target is never set blind.
  const sets = can(session.roles, "settings.dashboard", session.permissions) && registerSeesAll(session);
  const { rows, form } = await withTenant(session.tenantId, async (tx) => ({
    rows: await loadInsuranceTargets(tx, session, month),
    form: sets ? {
      set: Object.fromEntries(await loadMonthTargets(tx, session.tenantId, month)),
      last: Object.fromEntries(await loadMonthTargets(tx, session.tenantId, shiftMonth(month, -1))),
      staff: (await tx.execute(sql`SELECT id, name FROM users WHERE tenant_id = ${session.tenantId}::uuid AND status IN ('active', 'invited') ORDER BY name`)).rows as Array<{ id: string; name: string }>,
    } : null,
  }));
  const listed = new Set(rows.map((r) => r.id));
  const total = (k: "monthDone" | "yearDone" | "policies" | "monthTarget" | "policyTarget") => rows.reduce((n, r) => n + (r[k] ?? 0), 0);
  // Not everyone has a target, so the firm's bookings are not measured against the sum.
  const targets = [total("monthTarget") > 0 && formatINR(total("monthTarget")), total("policyTarget") > 0 && `${total("policyTarget").toLocaleString("en-IN")} policies`].filter(Boolean).join(", ");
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
            {form && (
              <SetMonthTargets
                key={month} month={month} monthLabel={monthName(month)} set={form.set} last={form.last}
                people={form.staff.filter((p) => listed.has(p.id))} others={form.staff.filter((p) => !listed.has(p.id))}
                yearly={Object.fromEntries(rows.filter((r) => r.yearTarget).map((r) => [r.id, Math.round(r.yearTarget! / 12)]))}
              />
            )}
            {session.roles.includes("owner") && <Link href="/dashboard/settings/targets" className={buttonClass("secondary", "sm")}>Year targets</Link>}
            {exports && <ReportExportButtons rows={rows} columns={COLUMNS.map((c) => ({ key: c.key, label: c.label }))} filename={`insurance-targets-${month}`} />}
          </div>
        }
      />
      <p className="text-sm text-muted-foreground">
        {total("policies").toLocaleString("en-IN")} policies · {formatINR(total("monthDone"))} booked · {formatINR(total("yearDone"))} this FY{targets && <> · Targets: {targets}</>}
      </p>
      <div className="rounded-lg border bg-card"><ReportTable columns={COLUMNS} rows={rows} /></div>
    </div>
  );
}
