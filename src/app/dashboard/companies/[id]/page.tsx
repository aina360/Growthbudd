/** One company: its details, the people there, and the people who have left it. */

import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { InlineEmpty } from "@/components/common/EmptyState";
import { RowActions } from "@/components/common/RowActions";
import { Details } from "@/components/company-master/Details";
import { AddPeopleButton } from "@/components/company-master/PersonDialogs";
import { LeaversTable, PeopleTable } from "@/components/company-master/tables";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { buttonClass } from "@/components/ui/button-class";
import { formatDate } from "@/lib/format";
import { companyTypeLabel } from "@/lib/company-master/entry";
import { requireCompanyPage } from "@/lib/company-master/page";
import { companyLeavers, companyPeople, getCompany } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, canEdit, context } = await requireCompanyPage();
  const { id } = await params;
  const data = await withTenant(session.tenantId, async (tx) => {
    const company = await getCompany(tx, session.tenantId, id);
    if (!company) return null;
    return {
      company,
      people: await companyPeople(tx, session.tenantId, company.id),
      leavers: await companyLeavers(tx, session.tenantId, company.id),
    };
  }, context);
  if (!data) notFound();
  const { company, people, leavers } = data;

  return (
    <div className="space-y-4">
      <PageHeaderCard
        title={company.name}
        subtitle={`${companyTypeLabel(company.companyType)}${company.status === "inactive" ? " · Inactive" : ""}`}
        breadcrumb={[{ label: "Company Master", href: "/dashboard/companies" }, { label: company.name }]}
        actions={canEdit && (
          <>
            <RowActions inline deleteUrl={`/api/companies/${company.id}`} itemLabel="company" itemName={company.name} redirectTo="/dashboard/companies" />
            <Link href={`/dashboard/companies/${company.id}/edit`} className={buttonClass("secondary")}>
              <Pencil className="size-4" aria-hidden /> Edit
            </Link>
            <AddPeopleButton companyId={company.id} companyName={company.name} />
          </>
        )}
      />

      <Card>
        <CardHeader title="Company details" />
        <CardBody>
          <Details
            items={[
              ["Our code with them", company.ourCode],
              ["Associated since", company.associatedSince && formatDate(company.associatedSince)],
              ["Phone", company.phone && <a className="hover:underline" href={`tel:${company.phone}`}>{company.phone}</a>],
              ["Email", company.email && <a className="hover:underline" href={`mailto:${company.email}`}>{company.email}</a>],
              ["Website / portal", company.website && <a className="text-primary hover:underline" href={company.website} target="_blank" rel="noopener noreferrer">{company.website}</a>],
              ["City", company.city],
              ["Address", company.address],
              ["Remarks", company.remarks],
            ]}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={`Employees (${people.length})`} subtitle="Open a person for their meetings, tasks, follow-ups and notes." />
        <div className="px-4 pb-4 sm:px-5">
          <PeopleTable rows={people} empty={<InlineEmpty message="No employees added yet." />} />
        </div>
      </Card>

      {leavers.length > 0 && (
        <Card>
          <CardHeader title="Former employees" subtitle="People who were here and are now at another company." />
          <div className="px-4 pb-4 sm:px-5">
            <LeaversTable rows={leavers} />
          </div>
        </Card>
      )}
    </div>
  );
}
