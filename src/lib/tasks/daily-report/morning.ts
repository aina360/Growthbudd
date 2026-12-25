/**
 * The morning email of yesterday's task report (Investment Options, 2026-12-17). A firm that also has the
 * daily attendance report gets that day's attendance PDF on the same mail, to the same addresses.
 *
 * Who receives it is the firm's own setting, `dashboard_settings.settings.dailyTaskReport.to`
 * (written by migration 0374) — never a constant here: a firm that is given the switch without an
 * address is sent nothing, so one firm's tasks can never go to another's inbox.
 *
 * Once per day: the day is claimed on that row before the send and given back if the send fails.
 */

import { sql } from "drizzle-orm";
import { withSystem, withTenant } from "@/db/client";
import { buildAttendanceReportPdf } from "@/lib/attendance/daily-report/build";
import { attendanceReportFileName, DAILY_ATTENDANCE_REPORT_FLAG } from "@/lib/attendance/daily-report/core";
import { loadTenantLicense } from "@/lib/auth/license";
import { recordAudit } from "@/lib/audit";
import { sendSystemEmail } from "@/lib/comms/system-email";
import { buildDailyReportPdf } from "./build";
import { DAILY_TASK_REPORT_FLAG, dailyReportFileName, indiaDay, indiaHour, previousDay, showDay } from "./core";
import { dailyReportMail } from "./mail";

export const SEND_FROM_HOUR = 8;
export const SEND_UNTIL_HOUR = 12;
const KEY = "dailyTaskReport";

export type SendOutcome = "sent" | "not_due" | "off" | "no_recipient" | "already_sent" | "failed";

/** Send this firm's report of yesterday, if it is the morning and it has not gone yet. */
export async function sendMorningReport(tenantId: string, now: Date = new Date()): Promise<SendOutcome> {
  const hour = indiaHour(now);
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return "not_due";
  const license = await loadTenantLicense(tenantId);
  if (license.featureFlags?.[DAILY_TASK_REPORT_FLAG] !== true || license.isRestricted) return "off";

  const date = previousDay(indiaDay(now));

  const claim = await withTenant(tenantId, async (tx) => {
    const row = await tx.execute(sql`
      SELECT settings -> ${KEY}::text AS v FROM dashboard_settings WHERE tenant_id = ${tenantId}::uuid FOR UPDATE
    `);
    const v = (row.rows[0] as { v?: { to?: unknown; sentFor?: unknown } } | undefined)?.v;
    const to = typeof v?.to === "string" ? v.to.trim() : "";
    if (!to) return { outcome: "no_recipient" as const };
    if (v?.sentFor === date) return { outcome: "already_sent" as const };
    await tx.execute(sql`
      UPDATE dashboard_settings
         SET settings = jsonb_set(settings, ${`{${KEY},sentFor}`}::text[], to_jsonb(${date}::text))
       WHERE tenant_id = ${tenantId}::uuid
    `);
    return { outcome: "claimed" as const, to, before: typeof v?.sentFor === "string" ? v.sentFor : null };
  });
  if (claim.outcome !== "claimed") return claim.outcome;

  const giveBack = () =>
    withTenant(tenantId, (tx) =>
      tx.execute(sql`
        UPDATE dashboard_settings
           SET settings = jsonb_set(settings, ${`{${KEY},sentFor}`}::text[], to_jsonb(${claim.before ?? ""}::text))
         WHERE tenant_id = ${tenantId}::uuid
      `),
    );

  try {
    const outcome = await mailReport(tenantId, date, claim.to, `daily-task-report:${tenantId}:${date}`, now, attendanceOn(license));
    if (outcome === "failed") await giveBack();
    return outcome;
  } catch (e) {
    await giveBack();
    throw e;
  }
}

/**
 * One extra send someone asked for: `dailyTaskReport.sendOnce = { to, date }` mails that day's report
 * to that address alone, at any hour, and the request is then gone. The morning mail and its
 * addresses are untouched. A send that fails is tried again on the next tick; a request older than
 * yesterday's report is dropped, so it can never fire days later.
 */
export async function sendRequestedReport(tenantId: string, now: Date = new Date()): Promise<"sent" | "none" | "off" | "expired" | "failed"> {
  const license = await loadTenantLicense(tenantId);
  if (license.featureFlags?.[DAILY_TASK_REPORT_FLAG] !== true || license.isRestricted) return "off";

  // Claimed by taking it off the row, so two workers can never both send it.
  const request = await withTenant(tenantId, async (tx) => {
    const row = await tx.execute(sql`
      SELECT settings -> ${KEY}::text -> 'sendOnce' AS v FROM dashboard_settings WHERE tenant_id = ${tenantId}::uuid FOR UPDATE
    `);
    const v = (row.rows[0] as { v?: { to?: unknown; date?: unknown } | null } | undefined)?.v;
    if (!v) return null;
    await tx.execute(sql`
      UPDATE dashboard_settings SET settings = settings #- ${`{${KEY},sendOnce}`}::text[] WHERE tenant_id = ${tenantId}::uuid
    `);
    return v;
  });
  if (!request) return "none";
  const to = typeof request.to === "string" ? request.to.trim() : "";
  const date = typeof request.date === "string" ? request.date : "";
  if (!to || date < previousDay(indiaDay(now))) return "expired";

  const giveBack = () =>
    withTenant(tenantId, (tx) =>
      tx.execute(sql`
        UPDATE dashboard_settings
           SET settings = jsonb_set(settings, ${`{${KEY},sendOnce}`}::text[], ${JSON.stringify({ to, date })}::jsonb)
         WHERE tenant_id = ${tenantId}::uuid
      `),
    );

  try {
    const outcome = await mailReport(tenantId, date, to, `daily-task-report:${tenantId}:${date}:once:${to}`, now, attendanceOn(license));
    if (outcome === "failed") await giveBack();
    return outcome;
  } catch (e) {
    await giveBack();
    throw e;
  }
}

const attendanceOn = (license: { featureFlags?: Record<string, unknown> | null }) =>
  license.featureFlags?.[DAILY_ATTENDANCE_REPORT_FLAG] === true;

/** Build one day's report (and attendance, where the firm has it), mail it and note it in the audit log. */
async function mailReport(
  tenantId: string,
  date: string,
  to: string,
  idempotencyKey: string,
  now: Date,
  withAttendance: boolean,
): Promise<"sent" | "failed"> {
  const { pdf, report, firmName } = await buildDailyReportPdf(tenantId, date, now);
  const attendance = withAttendance ? await buildAttendanceReportPdf(tenantId, date, now) : null;
  const result = await sendSystemEmail({
    tenantId,
    to,
    idempotencyKey,
    ...dailyReportMail({
      date,
      firmName,
      report,
      taskFile: { filename: dailyReportFileName(date), content: pdf },
      attendance: attendance && {
        report: attendance.report,
        file: { filename: attendanceReportFileName(date), content: attendance.pdf },
      },
    }),
  });
  if (!result.sent) {
    console.error(`[daily-task-report] not sent for ${tenantId}: ${result.reason} ${result.detail ?? ""}`);
    return "failed";
  }
  await withTenant(tenantId, (tx) =>
    recordAudit(tx, {
      tenantId,
      actorType: "system",
      action: "task.daily_report_emailed",
      entityType: "tenant",
      entityId: tenantId,
      meta: { date, to, tasks: report.totalTasks, attendance: withAttendance },
    }),
  );
  return "sent";
}

/** Firms with the switch on. The licence is checked again per firm before anything is read. */
export async function firmsWithDailyReport(): Promise<string[]> {
  return withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT DISTINCT tenant_id AS id
        FROM subscriptions
       WHERE feature_flags_override ->> ${DAILY_TASK_REPORT_FLAG}::text = 'true'
    `);
    return (r.rows as Array<{ id: string }>).map((x) => x.id);
  });
}
