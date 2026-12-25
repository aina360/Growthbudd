/** Company Master — mutual funds, insurance companies, banks and others, and the people at each. */

import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompactFilterBar } from "@/components/common/CompactFilterBar";
import { EmptyState, InlineEmpty } from "@/components/common/EmptyState";
import { CompaniesTable, PeopleTable } from "@/components/company-master/tables";
import { Card, CardHeader } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { COMPANY_TYPES, isCompanyType } from "@/lib/company-master/entry";
import { requireCompanyPage } from "@/lib/company-master/page";
import { listCompanies, searchPeople } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

type SP = Record<string, string | string[] | undefined>;

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { session, canEdit, context } = await requireCompanyPage();
  const sp = await searchParams;
  const type = isCompanyType(sp.type) ? sp.type : null;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";

  const { rows, counts, people } = await withTenant(session.tenantId, async (tx) => ({
    ...(await listCompanies(tx, session.tenantId, { type, q })),
    // A search also lists the people it finds, so a name opens the person directly.
    people: q ? await searchPeople(tx, session.tenantId, { type, q }) : [],
  }), context);

  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  const chips = [
    { value: null as string | null, label: "All", n: all },
    ...COMPANY_TYPES.map((t) => ({ value: t.value as string | null, label: t.plural, n: counts[t.value] ?? 0 })),
  ];
  const href = (value: string | null) => {
    const p = new URLSearchParams({ ...(value ? { type: value } : {}), ...(q ? { q } : {}) }).toString();
    return p ? `/dashboard/companies?${p}` : "/dashboard/companies";
  };
  const addHref = type ? `/dashboard/companies/new?type=${type}` : "/dashboard/companies/new";

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title="Company Master"
        actions={canEdit && (
          <Link href={addHref} className={buttonClass("primary")}>
            <Plus className="size-4" aria-hidden /> Add company
          </Link>
        )}
      />

      {!all && !q ? (
        <EmptyState
          icon={Building2}
          title="No companies yet"
          description="Add the mutual funds, insurance companies, banks and other companies you work with, then the people at each one — their meetings, tasks, follow-ups and notes stay with them."
          primary={canEdit ? { label: "Add the first company", href: "/dashboard/companies/new" } : undefined}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((c) => (
              <Link
                key={c.label}
                href={href(c.value)}
                aria-current={type === c.value ? "page" : undefined}
                className={`chip text-xs ${type === c.value ? "bg-primary text-primary-foreground" : "bg-secondary text-foreground hover:bg-secondary/70"}`}
              >
                {c.label} · {c.n}
              </Link>
            ))}
          </div>
          <CompactFilterBar totalCount={rows.length} filters={[{ type: "search", key: "q", placeholder: "Company or employee name, mobile, email…" }]} />
          <Card className="p-4 sm:p-5">
            <CompaniesTable rows={rows} canEdit={canEdit} empty={<InlineEmpty message={q ? "No company matches this search." : "No companies of this type yet."} />} />
          </Card>
          {people.length > 0 && (
            <Card>
              <CardHeader title="Employees matching the search" />
              <div className="px-4 pb-4 sm:px-5">
                <PeopleTable rows={people} showCompany />
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
