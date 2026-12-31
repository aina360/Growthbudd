import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { firmReports, mayOpen, seesInsuranceReports } from "@/lib/reports/insurance/engine";
import { INSURANCE_REPORTS, REPORT_GROUPS } from "@/lib/reports/insurance/specs";

export const dynamic = "force-dynamic";

const HOME = "/dashboard/reports/insurance";
/** Reports with a page of their own, beside the ones in specs.ts. */
const PAGES = [
  { key: "targets", title: "Targets", group: "Business" },
  { key: "weekly-meeting", title: "Weekly meeting", group: "Business" },
  { key: "renewal-calendar", title: "Renewal calendar", group: "Service" },
] as const;

/** Every insurance report this person may open. */
export default async function InsuranceReportsPage() {
  const session = await requireSession();
  if (!seesInsuranceReports(session)) notFound();
  const hrefOf = await firmReports(session);
  const all = [
    ...Object.entries(INSURANCE_REPORTS).filter(([, r]) => mayOpen(session, r)).map(([key, r]) => ({ href: hrefOf(key, r), title: r.title, group: r.group as string })),
    ...PAGES.map((p) => ({ href: `${HOME}/${p.key}`, title: p.title, group: p.group as string })),
  ];
  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeaderCard title="Insurance Reports" />
      {REPORT_GROUPS.map((group) => {
        const items = all.filter((r) => r.href && r.group === group);
        if (items.length === 0) return null;
        return (
          <section key={group} className="space-y-2">
            <h2 className="text-sm font-semibold text-muted-foreground">{group}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((r) => r.href && (
                <Link key={r.href} href={r.href} className="card-surface p-4 font-medium hover:border-primary">{r.title}</Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
