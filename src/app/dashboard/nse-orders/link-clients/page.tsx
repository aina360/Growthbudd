/**
 * Link existing NSE client codes — read the firm's client list from NSE and
 * match each code to a client by PAN (lib/nse/ucc-scan.ts). Owner only.
 * Opened from Settings → Integrations → NSE MF Invest.
 */
import { Link2 } from "lucide-react";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { NseLinkClients } from "@/components/nse/NseLinkClients";

export const dynamic = "force-dynamic";

export default async function LinkNseClientsPage() {
  const session = await requireSession();
  const crumbs = [{ label: "NSE Orders", href: "/dashboard/nse-orders" }, { label: "Link client codes" }];
  if (!session.roles.includes("owner")) {
    return (
      <div className="space-y-4">
        <PageHeaderCard title="Link NSE client codes" breadcrumb={crumbs} />
        <EmptyState icon={Link2} title="Only the firm owner can do this" description="Linking reads the firm's whole client list on NSE. A client's code can still be linked from their page." />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <PageHeaderCard title="Link NSE client codes" breadcrumb={crumbs} />
      <NseLinkClients />
    </div>
  );
}
