/**
 * The rows behind the daily attendance report — the only place it reads the database. Firm-wide:
 * only an owner login sees it.
 */

import { sql } from "drizzle-orm";
import { loadAttendancePolicy } from "@/lib/attendance/settings";
import {
  buildAttendanceReport,
  type AttendanceMember,
  type AttendancePunchRow,
  type AttendanceRecord,
  type AttendanceReport,
} from "./core";

type Tx = { execute: (q: any) => Promise<{ rows: any[] }>; select: any };

export type AttendanceReportData = {
  report: AttendanceReport;
  firm: { name: string; arn: string | null; logoUrl: string | null; primaryColor: string | null; secondaryColor: string | null };
};

export async function loadAttendanceReport(tx: Tx, tenantId: string, date: string, now: Date = new Date()): Promise<AttendanceReportData> {
  const policy = await loadAttendancePolicy(tx, tenantId);

  const members = await tx.execute(sql`
    SELECT u.id, u.name, (u.status = 'active') AS active, ('owner' = ANY(u.roles)) AS "isOwner"
      FROM users u
     WHERE u.tenant_id = ${tenantId}::uuid
       AND NOT ('platform_admin' = ANY(u.roles) OR 'investor' = ANY(u.roles))
  `);
  const records = await tx.execute(sql`
    SELECT a.employee_user_id AS "memberId", a.status, a.clock_in_at AS "clockInAt", a.clock_out_at AS "clockOutAt",
           a.total_minutes AS "totalMinutes", a.note, a.source
      FROM attendance a
     WHERE a.tenant_id = ${tenantId}::uuid AND a.attendance_date = ${date}::date
  `);
  const punches = await tx.execute(sql`
    SELECT p.employee_user_id AS "memberId", p.kind, p.at
      FROM attendance_punches p
     WHERE p.tenant_id = ${tenantId}::uuid AND p.attendance_date = ${date}::date
     ORDER BY p.at, p.created_at
  `);
  const firm = await tx.execute(sql`
    SELECT COALESCE(NULLIF(display_name, ''), legal_name) AS name, arn, logo_url AS "logoUrl",
           primary_color AS "primaryColor", secondary_color AS "secondaryColor"
      FROM tenants WHERE id = ${tenantId}::uuid
  `);

  return {
    report: buildAttendanceReport(
      date,
      members.rows as AttendanceMember[],
      records.rows as AttendanceRecord[],
      punches.rows as AttendancePunchRow[],
      policy,
      now,
    ),
    firm: (firm.rows[0] ?? { name: "", arn: null, logoUrl: null, primaryColor: null, secondaryColor: null }) as AttendanceReportData["firm"],
  };
}
