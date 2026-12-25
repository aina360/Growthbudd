/** The daily attendance report: who may download it, each member's entry and exit, and the PDF. */
import { describe, expect, it } from "vitest";
import {
  buildAttendanceReport,
  mayDownloadAttendanceReport,
  timeOfDay,
  type AttendanceMember,
  type AttendanceRecord,
} from "@/lib/attendance/daily-report/core";
import { renderAttendanceReportPdf } from "@/lib/attendance/daily-report/render";
import { DEFAULT_ATTENDANCE_POLICY } from "@/lib/attendance/policy";
import { buildDailyReport } from "@/lib/tasks/daily-report/core";
import { dailyReportMail } from "@/lib/tasks/daily-report/mail";

const DAY = "2026-12-23"; // a Wednesday
const at = (hhmm: string, day = DAY) => `${day}T${hhmm}:00+05:30`;
const member = (id: string, over: Partial<AttendanceMember> = {}): AttendanceMember => ({ id, name: id, active: true, isOwner: false, ...over });
const record = (memberId: string, over: Partial<AttendanceRecord> = {}): AttendanceRecord => ({
  memberId, status: "present", clockInAt: null, clockOutAt: null, totalMinutes: null, note: null, source: "clock", ...over,
});
const later = new Date(at("09:00", "2026-12-24"));

describe("who may download it", () => {
  it("is an owner of a switched-on firm, unless their list leaves it out", () => {
    expect(mayDownloadAttendanceReport({ flagOn: true, roles: ["owner"] })).toBe(true);
    expect(mayDownloadAttendanceReport({ flagOn: false, roles: ["owner"] })).toBe(false);
    expect(mayDownloadAttendanceReport({ flagOn: true, roles: ["branch_head"], permissions: ["attendance.report.download"] })).toBe(false);
    expect(mayDownloadAttendanceReport({ flagOn: true, roles: ["owner"], permissions: ["task.view.all"] })).toBe(false);
    expect(mayDownloadAttendanceReport({ flagOn: true, roles: ["owner"], permissions: ["attendance.report.download"] })).toBe(true);
  });
});

describe("the report", () => {
  it("prints India clock times, saying so when a time fell on another day", () => {
    expect(timeOfDay(at("09:58"), DAY)).toBe("9:58 am");
    expect(timeOfDay(at("12:05"), DAY)).toBe("12:05 pm");
    expect(timeOfDay(at("00:10", "2026-12-24"), DAY)).toBe("12:10 am (24/12)");
    expect(timeOfDay(null, DAY)).toBe("—");
  });

  it("takes the first clock-in and the last clock-out, and lists every member", () => {
    const report = buildAttendanceReport(
      DAY,
      [member("Asha"), member("Bina"), member("Chetan"), member("Dev", { active: false }), member("Owner", { isOwner: true })],
      [record("Asha", { clockInAt: at("10:30"), clockOutAt: at("18:30"), totalMinutes: 420 }), record("Chetan", { status: "on_leave", source: "manual" })],
      [
        { memberId: "Asha", kind: "in", at: at("10:30") },
        { memberId: "Asha", kind: "out", at: at("13:00") },
        { memberId: "Asha", kind: "in", at: at("14:00") },
        { memberId: "Asha", kind: "out", at: at("18:30") },
      ],
      DEFAULT_ATTENDANCE_POLICY,
      later,
    );
    expect(report.lines.map((l) => l.name)).toEqual(["Asha", "Bina", "Chetan"]);
    expect(report.lines[0]).toMatchObject({ entry: "10:30 am", exit: "6:30 pm", worked: "7h 0m", remarks: "Late by 20m" });
    expect(report.lines[0].punches).toContain("Out 1:00 pm");
    expect(report.lines[1]).toMatchObject({ status: "Not marked", entry: "—", exit: "—" });
    expect(report.lines[2].status).toBe("On Leave");
    expect(report).toMatchObject({ members: 3, present: 1, onLeave: 1, notIn: 1 });
  });

  it("shows no exit while someone is clocked back in", () => {
    const report = buildAttendanceReport(
      DAY,
      [member("Asha")],
      [record("Asha", { clockInAt: at("10:00"), clockOutAt: at("13:00") })],
      [
        { memberId: "Asha", kind: "in", at: at("10:00") },
        { memberId: "Asha", kind: "out", at: at("13:00") },
        { memberId: "Asha", kind: "in", at: at("14:00") },
      ],
      DEFAULT_ATTENDANCE_POLICY,
      later,
    );
    expect(report.lines[0]).toMatchObject({ entry: "10:00 am", exit: "—", remarks: "No exit time" });
  });

  it("goes on the morning mail with the task report, only for a firm that has it", () => {
    const report = buildDailyReport(DAY, [], [], []);
    const taskFile = { filename: "tasks.pdf", content: Buffer.from("t") };
    const attendance = {
      report: buildAttendanceReport(DAY, [member("Asha")], [], [], DEFAULT_ATTENDANCE_POLICY, later),
      file: { filename: "attendance.pdf", content: Buffer.from("a") },
    };
    const both = dailyReportMail({ date: DAY, firmName: "IO", report, taskFile, attendance });
    expect(both.subject).toContain("task and attendance");
    expect(both.text).toContain("Attendance: 0 present, 0 on leave, 1 absent or not marked");
    expect(both.attachments.map((a) => a.filename)).toEqual(["tasks.pdf", "attendance.pdf"]);
    const tasksOnly = dailyReportMail({ date: DAY, firmName: "IO", report, taskFile, attendance: null });
    expect(tasksOnly.subject).not.toContain("attendance");
    expect(tasksOnly.attachments).toEqual([taskFile]);
  });

  it("makes a PDF, over several pages for a long team", async () => {
    const team = Array.from({ length: 60 }, (_, i) => member(`Member ${i + 1}`));
    const report = buildAttendanceReport(DAY, team, [], [], DEFAULT_ATTENDANCE_POLICY, later);
    const pdf = await renderAttendanceReportPdf({ report, firm: { name: "Investment Options", arn: "ARN-1", logoUrl: null, primaryColor: null, secondaryColor: null } });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
  });
});
