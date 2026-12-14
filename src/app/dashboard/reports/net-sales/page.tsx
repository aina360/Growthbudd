import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { NetSalesBoard } from "@/components/reports/NetSalesBoard";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { loadProductLabels } from "@/lib/business/dropdowns-server";

export const dynamic = "force-dynamic";

export default async function NetSalesPage() {
  const session = await requireSession();
  const labels = await withTenant(session.tenantId, (tx) => loadProductLabels(tx));
  return (
    <div className="space-y-5 max-w-3xl">
      <PageHeaderCard title={<>Net Sales — by Platform</>} />

      <NetSalesBoard products={[...Object.entries(labels), ["__all__", "All products"]]} />
    </div>
  );
}
