/**
 * GET /api/reports/birthdays?format=pdf|xlsx&month=&upto=&rm=&branch= — the
 * Birthday report as a file (flag birthdayReport, 404 otherwise). The same
 * list as the page; "Bulk export clients" permission, since it carries contact
 * details. Audited.
 */

import { sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense, loadTenantLicense } from "@/lib/auth/license";
import { requireSession } from "@/lib/auth/session";
import { openReport } from "@/lib/reports/access";
import { birthdayShow, canDownloadBirthdays, canSeeBirthdays, loadBirthdays } from "@/lib/reports/birthdays";
import { BIRTHDAY_REPORT_FLAG, rangeLabel, resolveMonthRange } from "@/lib/reports/birthdays-core";
import { birthdayXlsx, renderBirthdayPdf, type BirthdayFirm } from "@/lib/reports/birthdays-file";
import { indiaDay, showDay } from "@/lib/tasks/daily-report/core";

export const dynamic = "force-dynamic";

const TYPES = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const;

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    const license = await loadTenantLicense(session.tenantId, session.roles);
    if (license.featureFlags?.[BIRTHDAY_REPORT_FLAG] !== true) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canSeeBirthdays(session) || !canDownloadBirthdays(session)) {
      return NextResponse.json({ error: "You do not have permission to download client details." }, { status: 403 });
    }
    await assertActiveLicense(session.tenantId, session.roles);

    const sp = Object.fromEntries(req.nextUrl.searchParams);
    const format = sp.format === "xlsx" ? "xlsx" : "pdf";
    const today = indiaDay(new Date());
    const range = resolveMonthRange(sp.month, sp.upto, today);

    const { list, firm, rm } = await withTenant(session.tenantId, async (tx) => {
      const ctx = await openReport(tx, session, sp, "month");
      const list = await loadBirthdays(tx, session.tenantId, ctx.scope, range, birthdayShow(license));
      const firm = await tx.execute(sql`
        SELECT COALESCE(NULLIF(display_name, ''), legal_name) AS name, arn, logo_url AS "logoUrl",
               primary_color AS "primaryColor", secondary_color AS "secondaryColor"
          FROM tenants WHERE id = ${session.tenantId}::uuid`);
      const rm = ctx.filters.rmId
        ? await tx.execute(sql`SELECT name FROM users WHERE id = ${ctx.filters.rmId}::uuid`)
        : null;
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "report.birthdays_downloaded",
        entityType: "tenant",
        entityId: session.tenantId,
        meta: { format, months: rangeLabel(range), clients: list.rows.length },
        piiAccessed: { source: "birthday_report", fields: ["dob", "contact"] },
        ...clientMetaFromHeaders(req.headers),
      });
      return {
        list,
        firm: firm.rows[0] as unknown as BirthdayFirm,
        rm: (rm?.rows[0] as { name?: string } | undefined)?.name ?? null,
      };
    });

    const count = list.total > list.rows.length ? `${list.rows.length} of ${list.total}` : String(list.total);
    const file =
      format === "xlsx"
        ? birthdayXlsx(list)
        : await renderBirthdayPdf(list, firm, [
            `Birthdays in ${rangeLabel(range)} - ${count} client${list.total === 1 ? "" : "s"}`,
            ...(rm ? [`RM: ${rm}`] : []),
            `Generated ${showDay(today)}`,
          ]);
    const name = `client-birthdays-${rangeLabel(range).toLowerCase().replace(/\s+/g, "-")}.${format}`;
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": TYPES[format],
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
