import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ReportAccessDialog } from "@/components/reports/insurance/ReportAccessDialog";
import { EXPORT_KEY, REPORT_PAGES } from "@/lib/reports/insurance/access";
import { firmReports, seesInsuranceReports } from "@/lib/reports/insurance/engine";
import { INSURANCE_REPORTS, REPORT_GROUPS } from "@/lib/reports/insurance/specs";

export const dynamic = "force-dynamic";

const HOME = "/dashboard/reports/insurance";

/** Every insurance report this person may open. */
export default async function InsuranceReportsPage() {
  const session = await requireSession();
  if (!seesInsuranceReports(session)) notFound();
  const { hrefOf, opensPage, access } = await firmReports(session);
  const all = [
    ...Object.entries(INSURANCE_REPORTS).map(([key, r]) => ({ key, href: hrefOf(key, r), title: r.title, group: r.group as string })),
    ...REPORT_PAGES.map((p) => ({ key: p.key as string, href: opensPage(p.key) ? `${HOME}/${p.key}` : null, title: p.title, group: p.group as string })),
  ];
  // A report that opens on a page elsewhere follows that page's own permission.
  const here = all.filter((r) => r.href?.startsWith(`${HOME}/`));
  const people = can(session.roles, "settings.users", session.permissions)
    ? await withTenant(session.tenantId, async (tx) => (await tx.execute(sql`
        SELECT id AS value, name AS label FROM users
         WHERE tenant_id = ${session.tenantId}::uuid AND status IN ('active', 'invited') AND NOT ('owner' = ANY(roles))
         ORDER BY ('insurance_team' = ANY(roles)) DESC, name`)).rows as Array<{ value: string; label: string }>)
    : null;
  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeaderCard
        title="Insurance Reports"
        actions={people && (
          <ReportAccessDialog reports={[...here.map(({ key, title }) => ({ key, title })), { key: EXPORT_KEY, title: "Download and print" }]} people={people} access={JSON.parse(JSON.stringify(Object.fromEntries(access)))} />
        )}
      />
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
