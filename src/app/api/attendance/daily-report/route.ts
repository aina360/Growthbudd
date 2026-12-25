/**
 * GET /api/attendance/daily-report?date=YYYY-MM-DD — every team member's entry and exit times on one
 * day, as a PDF. A firm with the `dailyAttendanceReport` switch (404 otherwise), Owner / Admin with
 * the "Download daily attendance report" permission (403 otherwise). Audited.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { attendanceReportEnabled, canDownloadAttendanceReport } from "@/lib/attendance/daily-report/access";
import { buildAttendanceReportPdf } from "@/lib/attendance/daily-report/build";
import { attendanceReportFileName } from "@/lib/attendance/daily-report/core";
import { isReportDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!(await attendanceReportEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!(await canDownloadAttendanceReport(session))) {
      return NextResponse.json({ error: "You do not have permission to download the daily attendance report." }, { status: 403 });
    }
    await assertActiveLicense(session.tenantId, session.roles);
    const date = req.nextUrl.searchParams.get("date");
    if (!isReportDay(date)) return NextResponse.json({ error: "Pick a date up to today." }, { status: 400 });

    const { pdf, report } = await buildAttendanceReportPdf(session.tenantId, date);
    await withTenant(session.tenantId, (tx) =>
      recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "attendance.daily_report_downloaded",
        entityType: "tenant",
        entityId: session.tenantId,
        meta: { date, members: report.members },
        ...clientMetaFromHeaders(req.headers),
      }),
    );
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${attendanceReportFileName(date)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
