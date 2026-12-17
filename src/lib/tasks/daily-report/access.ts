/** Who may download the daily task report (the rule is mayDownloadDailyReport in ./core). */

import { loadTenantLicense } from "@/lib/auth/license";
import { DAILY_TASK_REPORT_FLAG, mayDownloadDailyReport } from "./core";

type SessionLike = { tenantId: string; roles: string[]; permissions?: string[] | null };

export async function dailyReportEnabled(session: SessionLike): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[DAILY_TASK_REPORT_FLAG] === true;
}

export async function canDownloadDailyReport(session: SessionLike): Promise<boolean> {
  return mayDownloadDailyReport({
    flagOn: await dailyReportEnabled(session),
    roles: session.roles,
    permissions: session.permissions,
  });
}
