/** Add a company. */

import { redirect } from "next/navigation";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompanyForm } from "@/components/company-master/CompanyForm";
import { isCompanyType } from "@/lib/company-master/entry";
import { requireCompanyPage } from "@/lib/company-master/page";

export const dynamic = "force-dynamic";

export default async function NewCompanyPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { canEdit } = await requireCompanyPage();
  if (!canEdit) redirect("/dashboard/companies");
  const { type } = await searchParams;

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeaderCard title="Add company" breadcrumb={[{ label: "Company Master", href: "/dashboard/companies" }, { label: "Add company" }]} />
      <CompanyForm
        initial={{
          companyType: isCompanyType(type) ? type : "insurance",
          name: "", status: "active", ourCode: "", associatedSince: "", phone: "", email: "", website: "", address: "", city: "", remarks: "",
        }}
        cancelHref="/dashboard/companies"
      />
    </div>
  );
}
