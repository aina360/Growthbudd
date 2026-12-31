/** Client forms — what a client fills after choosing a quote, for each kind of policy, and how it goes out (flag "insuranceIssuance"). */

import { notFound } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { withTenant } from "@/db/client";
import { can } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { issuanceEnabled, loadIssuanceSettings, scopeOf } from "@/lib/insurance/issuance/service";
import { QUOTATIONS_HREF } from "@/lib/nav/short-menu";
import { ClientFormsSettings } from "@/components/insurance/issuance/ClientFormsSettings";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";

export const dynamic = "force-dynamic";

export default async function ClientFormsPage() {
  const session = await requireSession();
  if (!(await issuanceEnabled(session)) || !can(session.roles, "insurance.quotes.view", session.permissions)) notFound();
  const settings = await withTenant(session.tenantId, (tx) => loadIssuanceSettings(tx, session.tenantId), scopeOf(session));
  return (
    <div className="max-w-5xl space-y-5">
      <PageHeaderCard title={<><ClipboardList className="size-6 text-muted-foreground" aria-hidden /> Client forms</>} breadcrumb={[{ label: "Insurance", href: "/dashboard/insurance" }, { label: "Quotations", href: QUOTATIONS_HREF }, { label: "Client forms" }]} />
      <ClientFormsSettings start={settings} isOwner={session.roles.includes("owner")} tenantId={session.tenantId} />
    </div>
  );
}
