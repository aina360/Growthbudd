import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
import { SettingsDirectory } from "@/components/settings/SettingsDirectory";
import { eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { users } from "@/db/schema";
import { requireSession } from "@/lib/auth/session";
import { navEnabledForUser } from "@/lib/nav/enabled-for-user";
import { canViewAgencies } from "@/lib/agencies/access";
import { can } from "@/lib/auth/rbac";
import { MAILS_PATH } from "@/lib/insurance/mails/core";
import { mailsEnabled } from "@/lib/insurance/mails/service";

export const dynamic = "force-dynamic";

/**
 * Pages that moved here from the sidebar (2026-10-01) keep the sidebar's
 * access rules — its roles, plus the module kill-switch and the firm / user
 * nav grants (`navEnabledForUser`, under `key` when it differs from the href) —
 * so a card shows only to someone the menu would have shown the page to.
 * Mirror the item's `roles` / `accessKey` in PALETTE_ONLY (dashboard/layout.tsx).
 */
const DATA_ADMIN_ROLES = ["owner", "back_office", "ops"];
const GATED: Array<{ href: string; key?: string; roles?: string[]; orTicked?: string }> = [
  { href: "/dashboard/communications" },
  { href: "/dashboard/templates" },
  { href: "/dashboard/settings/blueprints" },
  { href: "/dashboard/automations", key: "/dashboard/workflows/rules" },
  { href: "/dashboard/employees", roles: ["owner", "branch_head"] },
  { href: "/dashboard/schemes", roles: DATA_ADMIN_ROLES, orTicked: "scheme.add" },
  // Follows the Insurance module; who may open it is checked below.
  { href: "/dashboard/agencies", key: "/dashboard/insurance" },
  { href: "/dashboard/settings/company-master", key: "/dashboard/insurance" },
  { href: "/dashboard/amc-empanelments", roles: DATA_ADMIN_ROLES },
];

/** The sections, their order and the search live in SettingsDirectory. */
export default async function SettingsPage() {
  const session = await requireSession();
  const userModules = await withTenant(session.tenantId, async (tx) => {
    const [u] = await tx.select({ m: users.enabledModules }).from(users).where(eq(users.id, session.userId)).limit(1);
    return (u?.m as string[] | null) ?? null;
  });
  const hidden: string[] = [];
  for (const g of GATED) {
    // A permission ticked for this person shows the page outside `roles` too.
    const ticked = !!g.orTicked && !!session.permissions?.includes(g.orTicked);
    const roleOk = !g.roles || ticked || session.roles.some((r) => r === "owner" || g.roles!.includes(r));
    if (!roleOk || !(await navEnabledForUser(session, userModules, g.key ?? g.href))) hidden.push(g.href);
  }
  if (!canViewAgencies(session)) hidden.push("/dashboard/agencies", "/dashboard/settings/company-master");
  if (!can(session.roles, "settings.users", session.permissions)) hidden.push("/dashboard/settings/menu-by-role");
  if (!can(session.roles, "settings.dashboard", session.permissions) || !(await mailsEnabled(session))) hidden.push(MAILS_PATH);
  return (
    <div className="space-y-6 max-w-6xl">
      <PageHeaderCard title={<>Settings</>} />
      <SettingsDirectory hidden={hidden} />
    </div>
  );
}
