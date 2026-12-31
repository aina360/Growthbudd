import { PanelLeft } from "lucide-react";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { EmptyState } from "@/components/common/EmptyState";
import { loadFirmMenu } from "@/lib/nav/firm-menu";
import { MENU_ROLES, roleMenu, withInsuranceDesk, type MenuRole } from "@/lib/nav/short-menu";
import { INSURANCE_DESK_FLAG } from "@/lib/auth/insurance-desk";
import { loadTenantLicense } from "@/lib/auth/license";
import { RFQ_FLAG } from "@/lib/insurance/rfq/core";
import { MenuByRoleForm } from "./MenuByRoleForm";

export const dynamic = "force-dynamic";

/** Settings → Menu by role: the sidebar items each role sees first (lib/nav/short-menu.ts). */
export default async function MenuByRolePage() {
  const session = await requireSession();
  if (!can(session.roles, "settings.users", session.permissions)) {
    return (
      <div className="mt-6">
        <EmptyState
          icon={PanelLeft}
          title="Only an administrator can change the menu"
          description="Ask the firm owner if a role needs a different menu."
          primary={{ href: "/dashboard/settings", label: "Back to settings" }}
        />
      </div>
    );
  }
  const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags;
  const desk = flags?.[INSURANCE_DESK_FLAG] === true;
  const firm = withInsuranceDesk(
    await withTenant(session.tenantId, (tx) => loadFirmMenu(tx, session.tenantId)),
    desk,
  );
  const menus = Object.fromEntries(MENU_ROLES.map(({ key }) => [key, roleMenu(key, firm)])) as Record<MenuRole, string[]>;

  return (
    <div className="space-y-5">
      <PageHeaderCard title={<><PanelLeft className="size-6 text-muted-foreground" /> Menu by role</>} />
      <MenuByRoleForm onePolicyList={desk} rfq={flags?.[RFQ_FLAG] === true} reports={flags?.insuranceReports === true} initial={{ enabled: firm?.enabled !== false, menus, only: firm?.only ?? [] }} />
    </div>
  );
}
