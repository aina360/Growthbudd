import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { EmptyState } from "@/components/common/EmptyState";
import { FileText } from "lucide-react";
import { loadProposalSettings } from "@/lib/proposals/settings";
import { ProposalSettingsForm } from "./ProposalSettingsForm";

export const dynamic = "force-dynamic";

/** Settings → Proposals (lib/proposals/settings-core.ts): return caps, the Reject rule, acceptance code, model portfolios. */
export default async function ProposalSettingsPage() {
  const session = await requireSession();
  if (!can(session.roles, "settings.dashboard", session.permissions)) {
    return (
      <div className="mt-6">
        <EmptyState
          icon={FileText}
          title="Only an administrator can change the proposal rules"
          description="They decide the highest return an RM may assume and the firm's model portfolios. Ask the firm owner if they need to change."
          primary={{ href: "/dashboard/settings", label: "Back to settings" }}
        />
      </div>
    );
  }
  const settings = await withTenant(session.tenantId, (tx) => loadProposalSettings(tx, session.tenantId));
  return (
    <div className="max-w-4xl space-y-6">
      <PageHeaderCard title="Proposals" breadcrumb={[{ label: "Settings", href: "/dashboard/settings" }, { label: "Proposals" }]} />
      <ProposalSettingsForm initial={settings} />
    </div>
  );
}
