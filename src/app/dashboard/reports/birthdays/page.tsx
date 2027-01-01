/**
 * Birthday report (flag birthdayReport, Investment Options 2026-12-31): the
 * clients whose birthday falls this month, or between the dates picked, with their
 * mobile, email and date of birth, and a PDF / Excel download.
 * List lib/reports/birthdays.ts; files birthdays-file.ts.
 */

import { notFound } from "next/navigation";
import { Cake, FileDown, FileSpreadsheet } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense, loadTenantLicense } from "@/lib/auth/license";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { DownloadButton } from "@/components/common/SecureLinkButtons";
import { buttonClass } from "@/components/ui/button-class";
import { BirthdayFilterBar } from "@/components/reports/BirthdayFilterBar";
import { ReportTable, type ReportColumn } from "@/components/reports/ReportTable";
import { openReport, reportFilterOptions } from "@/lib/reports/access";
import { birthdayShow, canDownloadBirthdays, canSeeBirthdays, loadBirthdays } from "@/lib/reports/birthdays";
import {
  BIRTHDAY_REPORT_FLAG,
  birthdayFileName,
  monthRange,
  rangeTitle,
  resolveBirthdayRange,
  showDob,
} from "@/lib/reports/birthdays-core";
import { indiaDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export default async function BirthdayReportPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const session = await requireSession();
  await assertActiveLicense(session.tenantId, session.roles);
  const license = await loadTenantLicense(session.tenantId, session.roles);
  if (license.featureFlags?.[BIRTHDAY_REPORT_FLAG] !== true || !canSeeBirthdays(session)) notFound();

  const today = indiaDay(new Date());
  const range = resolveBirthdayRange(one(sp.from), one(sp.to), today);
  const { list, filters, options } = await withTenant(session.tenantId, async (tx) => {
    const ctx = await openReport(tx, session, sp, "month");
    const list = await loadBirthdays(tx, session.tenantId, ctx.scope, range, birthdayShow(license));
    return { list, filters: ctx.filters, options: await reportFilterOptions(tx, session, ctx) };
  });

  const { show } = list;
  const columns: ReportColumn[] = [
    { key: "name", label: "Name", link: { base: "/dashboard/investors/", idKey: "id" } },
    ...(show.mobile ? [{ key: "mobile", label: "Mobile" }] : []),
    ...(show.email ? [{ key: "email", label: "Email" }] : []),
    show.year ? { key: "dob", label: "Date of Birth", format: "date" as const } : { key: "birthday", label: "Birthday" },
    { key: "cfe", label: "CFE" },
  ];
  // A hidden year never reaches the browser.
  const rows = list.rows.map(({ dob, ...r }) => (show.year ? { ...r, dob } : { ...r, birthday: showDob(dob, false) }));

  const query = new URLSearchParams(range);
  if (filters.rmId) query.set("rm", filters.rmId);
  if (filters.branchId) query.set("branch", filters.branchId);
  const fileName = birthdayFileName(range);
  const title = rangeTitle(range);

  return (
    <div className="space-y-5 max-w-7xl">
      <PageHeaderCard
        title={<><Cake className="size-6 text-muted-foreground" /> Birthday Report</>}
        actions={
          canDownloadBirthdays(session) ? (
            <div className="flex flex-wrap gap-2">
              <DownloadButton url={`/api/reports/birthdays?${query}&format=pdf`} filename={`${fileName}.pdf`} className={buttonClass("secondary", "sm", "gap-1.5")}>
                <FileDown className="size-4" /> PDF
              </DownloadButton>
              <DownloadButton url={`/api/reports/birthdays?${query}&format=xlsx`} filename={`${fileName}.xlsx`} className={buttonClass("secondary", "sm", "gap-1.5")}>
                <FileSpreadsheet className="size-4" /> Excel
              </DownloadButton>
            </div>
          ) : undefined
        }
      />

      <BirthdayFilterBar
        range={range}
        thisMonth={monthRange(today)}
        offerPeople={options.offerPeople}
        rm={filters.rmId}
        branch={filters.branchId}
        people={options.people}
        branches={options.branches}
      />

      <div className="card-surface overflow-hidden">
        <div className="border-b px-4 py-3 text-sm">
          <span className="font-semibold">{title}</span>
          <span className="ml-2 text-muted-foreground">
            {list.total > list.rows.length ? `${list.rows.length} of ${list.total}` : list.total} client{list.total === 1 ? "" : "s"}
          </span>
        </div>
        <ReportTable
          columns={columns}
          rows={rows}
          emptyTitle={title.replace("Birthdays", "No birthdays")}
          emptyDescription="Only current clients with a date of birth on record are listed."
        />
      </div>
    </div>
  );
}
