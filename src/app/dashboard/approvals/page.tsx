/**
 * Approvals — everything waiting for the viewer's decision, in one list
 * (lib/approvals/load.ts). Open to anyone who can open the dashboard: it only
 * ever holds what this person may decide.
 */

import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { ApprovalsList } from "@/components/approvals/ApprovalsList";
import { loadMyApprovals } from "@/lib/approvals/load";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const session = await requireSession();
  const items = await withTenant(session.tenantId, (tx) => loadMyApprovals(tx, session), {
    userId: session.userId, branchId: session.branchId ?? undefined, roles: session.roles,
  });
  return (
    <div className="space-y-5">
      <PageHeaderCard
        title={items.length ? <>Approvals <span className="tabular-nums text-muted-foreground">{items.length}</span></> : "Approvals"}
      />
      <ApprovalsList items={items} />
    </div>
  );
}
