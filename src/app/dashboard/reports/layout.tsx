import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { loadTenantLicense } from "@/lib/auth/license";
import { requirePageSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";

/**
 * Coarse gate for the entire Reports & MIS area. The /reports tree is MIXED:
 *   - manager-grade MIS (catalog, business-mis, net-sales, efforts, …) — firm
 *     financials + per-RM performance, restricted to the report audience.
 *   - RM-facing insight tools (churn-risk, tax-harvesting, cross-sell) that a
 *     plain RM legitimately uses on their own book.
 * So this layout only keeps OUT roles with no business reason to be here
 * (marketing, investor-portal, etc.); it admits anyone holding a reports OR
 * investor-view capability. Fine-grained control is enforced per-surface:
 *   - manager-only DATA APIs each require reports.business/reports.manage;
 *   - manager-only INLINE pages (e.g. business-mis) gate themselves;
 *   - RM tools scope their own queries to the caller's book.
 */
export default async function ReportsLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePageSession();
  const path = (await headers()).get("x-pathname") ?? "";
  const flags = (await loadTenantLicense(session.tenantId, session.roles)).featureFlags ?? {};
  // Insurance Reports, a module of its own (per-firm switch "insuranceReports").
  const insurance = flags.insuranceReports === true && /^\/dashboard\/reports\/insurance(\/|$)/.test(path);
  const allowed =
    can(session.roles, "reports.business", session.permissions) ||
    can(session.roles, "reports.manage", session.permissions) ||
    can(session.roles, "reports.team", session.permissions) ||
    (insurance && can(session.roles, "reports.insurance", session.permissions)) ||
    can(session.roles, "investor.view.all", session.permissions) ||
    can(session.roles, "investor.view.assigned", session.permissions);
  if (!allowed) redirect("/dashboard");
  // A firm with "reportsOwnOnly" (We Care) keeps only its own custom reports:
  // the built-in library and every built-in report page lead there instead,
  // except the insurance reports, which are a module of their own.
  if (path.startsWith("/dashboard/reports") && !path.startsWith("/dashboard/reports/custom") && !insurance && flags.reportsOwnOnly === true) {
    redirect("/dashboard/reports/custom");
  }
  // The column headings stay in view while a report scrolls (globals.css, .report-heads).
  return flags.fixedReportHeads === true ? <div className="report-heads contents">{children}</div> : <>{children}</>;
}
