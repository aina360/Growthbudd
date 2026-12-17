/**
 * GET /api/tasks/daily-report?date=YYYY-MM-DD — one day's task report as a PDF.
 * A firm with the `dailyTaskReport` switch (404 otherwise), Owner / Admin with the
 * "Download daily task report" permission (403 otherwise). Audited.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { canDownloadDailyReport, dailyReportEnabled } from "@/lib/tasks/daily-report/access";
import { buildDailyReportPdf } from "@/lib/tasks/daily-report/build";
import { dailyReportFileName, isReportDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!(await dailyReportEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!(await canDownloadDailyReport(session))) {
      return NextResponse.json({ error: "You do not have permission to download the daily task report." }, { status: 403 });
    }
    await assertActiveLicense(session.tenantId, session.roles);
    const date = req.nextUrl.searchParams.get("date");
    if (!isReportDay(date)) return NextResponse.json({ error: "Pick a date up to today." }, { status: 400 });

    const { pdf, report } = await buildDailyReportPdf(session.tenantId, date);
    await withTenant(session.tenantId, (tx) =>
      recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "task.daily_report_downloaded",
        entityType: "tenant",
        entityId: session.tenantId,
        meta: { date, tasks: report.totalTasks },
        ...clientMetaFromHeaders(req.headers),
      }),
    );
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${dailyReportFileName(date)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
