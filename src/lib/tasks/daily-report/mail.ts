/** What the morning mail says and carries. Pure. */

import type { AttendanceReport } from "@/lib/attendance/daily-report/core";
import { showDay, type DailyReport } from "./core";

type Attachment = { filename: string; content: Buffer };

export function dailyReportMail(v: {
  date: string;
  firmName: string;
  report: DailyReport;
  taskFile: Attachment;
  attendance: { report: AttendanceReport; file: Attachment } | null;
}): { subject: string; text: string; attachments: Attachment[] } {
  const { report, attendance } = v;
  const completed = report.sections.reduce((n, s) => n + s.completed, 0);
  const what = attendance ? "task and attendance" : "task";
  const lines = [
    `Daily ${what} report of ${showDay(v.date)} — ${v.firmName}`,
    "",
    `Tasks of the day: ${report.totalTasks} (${completed} completed, ${report.totalTasks - completed} pending)`,
    `All tasks still pending: ${report.pendingTotal.pending} (${report.pendingTotal.overdue} overdue)`,
    ...(attendance
      ? [
          `Attendance: ${attendance.report.present} present, ${attendance.report.onLeave} on leave, ${attendance.report.notIn} absent or not marked`,
        ]
      : []),
    "",
    attendance
      ? "Both reports are attached. They can also be downloaded for any date from the Tasks and Attendance pages."
      : "The full report is attached. It can also be downloaded for any date from the Tasks page.",
  ];
  return {
    subject: `Daily ${what} report — ${showDay(v.date)}`,
    text: lines.join("\n"),
    attachments: attendance ? [v.taskFile, attendance.file] : [v.taskFile],
  };
}
