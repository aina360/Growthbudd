/** Who may download the daily attendance report (the rule is mayDownloadAttendanceReport in ./core). */

import { loadTenantLicense } from "@/lib/auth/license";
import { DAILY_ATTENDANCE_REPORT_FLAG, mayDownloadAttendanceReport } from "./core";

type SessionLike = { tenantId: string; roles: string[]; permissions?: string[] | null };

export async function attendanceReportEnabled(session: SessionLike): Promise<boolean> {
  const license = await loadTenantLicense(session.tenantId, session.roles);
  return license.featureFlags?.[DAILY_ATTENDANCE_REPORT_FLAG] === true;
}

export async function canDownloadAttendanceReport(session: SessionLike): Promise<boolean> {
  return mayDownloadAttendanceReport({
    flagOn: await attendanceReportEnabled(session),
    roles: session.roles,
    permissions: session.permissions,
  });
}
