/** WCA CRM import: clients, policies, claims and agencies from the insurance CRM. Logic: lib/imports/wca/*. */
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { mayImportWca } from "@/lib/imports/wca/access";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { WcaImport } from "@/components/imports/wca/WcaImport";
import { WcaRfqImport } from "@/components/imports/wca/WcaRfqImport";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export default async function WcaImportPage() {
  const session = await requireSession();
  if (!(await mayImportWca(session))) notFound();
  return (
    <div className="space-y-4 max-w-5xl">
      <PageHeaderCard
        title="Import from WCA CRM"
        breadcrumb={[{ label: "Clients", href: "/dashboard/investors" }, { label: "Import", href: "/dashboard/investors/import" }, { label: "WCA CRM" }]}
      />
      <WcaImport />
      {(await mayRaiseRfq(session)) && <WcaRfqImport />}
    </div>
  );
}
