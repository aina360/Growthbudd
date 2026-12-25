/**
 * The daily attendance report (Investment Options, 2026-12-25): every team member's entry and exit
 * time on one India day.
 *
 * Pure — who may download it and every line in it are decided here.
 */

import {
  ATTENDANCE_STATUS_LABELS,
  computeAttendanceFlags,
  fmtMinutes,
  isWeekOffDow,
  type AttendancePolicy,
} from "@/lib/attendance/policy";

export const DAILY_ATTENDANCE_REPORT_FLAG = "dailyAttendanceReport";
export const DAILY_ATTENDANCE_REPORT_CAP = "attendance.report.download";

/**
 * Owner / Admin logins of a firm with the report switched on. The permission ("Download daily
 * attendance report") can be unticked for one admin: an owner passes every other check whatever
 * their list says, so this one reads the list itself.
 */
export function mayDownloadAttendanceReport(v: {
  flagOn: boolean;
  roles: string[] | undefined;
  permissions?: string[] | null;
}): boolean {
  if (!v.flagOn || !v.roles?.includes("owner")) return false;
  return !v.permissions?.length || v.permissions.includes(DAILY_ATTENDANCE_REPORT_CAP);
}

export type AttendanceMember = { id: string; name: string; active: boolean; isOwner: boolean };
export type AttendanceRecord = {
  memberId: string;
  status: string;
  clockInAt: Date | string | null;
  clockOutAt: Date | string | null;
  totalMinutes: number | null;
  note: string | null;
  source: string | null;
};
export type AttendancePunchRow = { memberId: string; kind: "in" | "out"; at: Date | string };

export type AttendanceLine = {
  name: string;
  status: string;
  entry: string;
  exit: string;
  worked: string;
  /** Every clock-in and clock-out, when there was more than one pair. */
  punches: string;
  remarks: string;
  present: boolean;
};

export type AttendanceReport = {
  date: string;
  lines: AttendanceLine[];
  members: number;
  present: number;
  onLeave: number;
  notIn: number;
};

const IST_MS = 5.5 * 3_600_000;

/** "9:58 am" in India; a time that fell on another day says which. */
export function timeOfDay(at: Date | string | null | undefined, day: string): string {
  if (!at) return "—";
  const t = new Date(new Date(at).getTime() + IST_MS);
  const h = t.getUTCHours();
  const clock = `${h % 12 || 12}:${String(t.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
  const on = t.toISOString().slice(0, 10);
  return on === day ? clock : `${clock} (${on.slice(8)}/${on.slice(5, 7)})`;
}

export function buildAttendanceReport(
  date: string,
  members: AttendanceMember[],
  records: AttendanceRecord[],
  punches: AttendancePunchRow[],
  policy: AttendancePolicy,
  now: Date = new Date(),
): AttendanceReport {
  const recordOf = new Map(records.map((r) => [r.memberId, r]));
  const punchesOf = new Map<string, AttendancePunchRow[]>();
  for (const p of [...punches].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())) {
    punchesOf.set(p.memberId, [...(punchesOf.get(p.memberId) ?? []), p]);
  }

  const today = new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
  const dayOver = date < today || now.getTime() >= new Date(`${date}T${policy.workEnd}:00+05:30`).getTime();
  const weekOff = isWeekOffDow(new Date(`${date}T00:00:00Z`).getUTCDay(), policy.weekOffDays);

  const lines: AttendanceLine[] = [];
  let present = 0;
  let onLeave = 0;
  let notIn = 0;
  for (const m of [...members].sort((a, b) => a.name.localeCompare(b.name))) {
    const r = recordOf.get(m.id);
    const day = punchesOf.get(m.id) ?? [];
    const cameIn = !!(r?.clockInAt || day.length);
    // Someone who left is listed only for a day they have a time on; an owner the firm does not
    // track, only when they clocked in.
    if (!m.active && !cameIn) continue;
    if (m.isOwner && !policy.trackOwners && !cameIn) continue;

    const entryAt = day.find((p) => p.kind === "in")?.at ?? r?.clockInAt ?? null;
    // The last punch is the exit only when it is a clock-out: clocked back in means still inside.
    const last = day[day.length - 1];
    const exitAt = last ? (last.kind === "out" ? last.at : null) : r?.clockOutAt ?? null;

    let status: string;
    if (r && r.status === "absent" && r.source === "auto" && !cameIn && !dayOver) status = "Not clocked in";
    else if (r) status = ATTENDANCE_STATUS_LABELS[r.status] ?? r.status;
    else if (cameIn) status = "Present";
    else status = weekOff ? ATTENDANCE_STATUS_LABELS.week_off : "Not marked";

    const worked = r?.status === "present" || r?.status === "half_day" || (!r && cameIn);
    const remarks: string[] = [];
    if (worked && !weekOff) {
      const f = computeAttendanceFlags(date, entryAt, exitAt, policy);
      if (f.isLate) remarks.push(`Late by ${fmtMinutes(f.lateMinutes)}`);
      if (f.isEarlyOut) remarks.push(`Left ${fmtMinutes(f.earlyMinutes)} early`);
    }
    if (entryAt && !exitAt) remarks.push(date < today ? "No exit time" : "Not clocked out yet");
    if (r?.note?.trim()) remarks.push(r.note.trim());

    if (cameIn || r?.status === "present" || r?.status === "half_day") present++;
    else if (r?.status === "on_leave") onLeave++;
    else if (status === "Absent" || status === "Not clocked in" || status === "Not marked") notIn++;

    lines.push({
      name: m.active ? m.name : `${m.name} (inactive)`,
      status,
      entry: timeOfDay(entryAt, date),
      exit: timeOfDay(exitAt, date),
      worked: fmtMinutes(r?.totalMinutes),
      punches: day.length > 2 ? day.map((p) => `${p.kind === "in" ? "In" : "Out"} ${timeOfDay(p.at, date)}`).join(" · ") : "—",
      remarks: remarks.join(" · ") || "—",
      present: cameIn,
    });
  }

  return { date, lines, members: lines.length, present, onLeave, notIn };
}

export function attendanceReportFileName(date: string): string {
  return `daily-attendance-report-${date}.pdf`;
}
