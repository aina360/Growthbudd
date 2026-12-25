/** Edit a company. */

import { notFound, redirect } from "next/navigation";
import { withTenant } from "@/db/client";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompanyForm } from "@/components/company-master/CompanyForm";
import { requireCompanyPage } from "@/lib/company-master/page";
import { getCompany } from "@/lib/company-master/service";

export const dynamic = "force-dynamic";

export default async function EditCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { session, canEdit, context } = await requireCompanyPage();
  const { id } = await params;
  if (!canEdit) redirect(`/dashboard/companies/${id}`);
  const company = await withTenant(session.tenantId, (tx) => getCompany(tx, session.tenantId, id), context);
  if (!company) notFound();
  const back = `/dashboard/companies/${company.id}`;

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeaderCard
        title={`Edit ${company.name}`}
        breadcrumb={[{ label: "Company Master", href: "/dashboard/companies" }, { label: company.name, href: back }, { label: "Edit" }]}
      />
      <CompanyForm
        id={company.id}
        initial={{
          companyType: company.companyType,
          name: company.name,
          status: company.status,
          ourCode: company.ourCode ?? "",
          associatedSince: company.associatedSince ?? "",
          phone: company.phone ?? "",
          email: company.email ?? "",
          website: company.website ?? "",
          address: company.address ?? "",
          city: company.city ?? "",
          remarks: company.remarks ?? "",
        }}
        cancelHref={back}
      />
    </div>
  );
}
