/**
 * Settings → Company master: the Life Insurance, General Insurance and Fixed
 * Deposit companies. The Agency Master picks its company from here.
 */
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { CompanyMasterList } from "@/components/product-companies/CompanyMasterList";
import { canManageAgencies, canViewAgencies } from "@/lib/agencies/access";
import { listCompanies } from "@/lib/product-companies/service";

export const dynamic = "force-dynamic";

export default async function CompanyMasterPage() {
  const session = await requireSession();
  if (!canViewAgencies(session)) redirect("/dashboard/settings");
  const companies = await withTenant(session.tenantId, (tx) => listCompanies(tx, session.tenantId));

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeaderCard
        title={<><Building2 className="size-6 text-muted-foreground" /> Company master</>}
        breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Company master" }]}
      />
      <CompanyMasterList companies={companies} canManage={canManageAgencies(session)} />
    </div>
  );
}
