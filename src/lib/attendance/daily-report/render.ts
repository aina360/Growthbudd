/** The daily attendance report as a PDF (A4, landscape): one row per team member. */

import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { drawContinuationHeader, drawPageNumbers, drawReportHeader } from "@/lib/pdf/report-header";
import { embedLogo, hexToRgb } from "@/lib/finance/valuation-pdf";
import { indiaDay, showDay } from "@/lib/tasks/daily-report/core";
import { wrap } from "@/lib/tasks/daily-report/render";
import type { AttendanceReportData } from "./load";

const W = 841.89;
const H = 595.28;
const M = 36;
const FLOOR = M + 16;
const SIZE = 8.5;
const LINE = 11;
const PAD = 5;

const INK = rgb(0.09, 0.12, 0.2);
const SLATE = rgb(0.42, 0.47, 0.55);
const RULE = rgb(0.88, 0.9, 0.93);
const BAND = rgb(0.95, 0.96, 0.98);
const RED = rgb(0.72, 0.11, 0.11);
const ACCENT = rgb(0.05, 0.65, 0.91);

const COLUMNS = [
  { title: "Team member", width: 150 },
  { title: "Status", width: 74 },
  { title: "Entry time", width: 72 },
  { title: "Exit time", width: 72 },
  { title: "Time worked", width: 76 },
  { title: "All entries and exits", width: 176 },
  { title: "Remarks", width: 149 },
];

export async function renderAttendanceReportPdf(data: AttendanceReportData, now: Date = new Date()): Promise<Buffer> {
  const { report, firm } = data;
  const doc = await PDFDocument.create();
  const { font, bold, rupeeOk } = await embedPdfFonts(doc);
  const clean = (s: string) => (rupeeOk ? s.replace(/[\u0000-\u001f\u007f]+/g, " ") : pdfSanitize(s) || "-");
  const primary = hexToRgb(firm.primaryColor);
  const secondary = firm.secondaryColor ? hexToRgb(firm.secondaryColor) : ACCENT;
  const logo = await embedLogo(doc, firm.logoUrl);
  const generated = `${showDay(indiaDay(now))}, ${now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}`;

  let page: PDFPage = doc.addPage([W, H]);
  let y = drawReportHeader({
    page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, logo, firmName: firm.name,
    title: "DAILY ATTENDANCE REPORT", subtitles: [`Attendance of ${showDay(report.date)}`, `Generated ${generated}`],
    arn: firm.arn, primary, secondary,
  });

  const text = (s: string, x: number, at: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) =>
    page.drawText(clean(s), { x, y: at, size: opts.size ?? SIZE, font: opts.bold ? bold : font, color: opts.color ?? INK });

  const columnHeads = () => {
    page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: BAND });
    let x = M;
    for (const c of COLUMNS) {
      text(c.title, x + PAD, y - 13, { bold: true, color: SLATE });
      x += c.width;
    }
    y -= 20;
  };

  text(
    `${report.members} team member${report.members === 1 ? "" : "s"} · ${report.present} present · ${report.onLeave} on leave · ${report.notIn} absent or not marked`,
    M, y - 4, { size: 9.5, color: SLATE },
  );
  y -= 20;
  columnHeads();

  for (const l of report.lines) {
    const cells = [l.name, l.status, l.entry, l.exit, l.worked, l.punches, l.remarks];
    const wrapped = cells.map((c, i) => wrap(clean(c), font, SIZE, COLUMNS[i].width - 2 * PAD));
    const height = Math.max(...wrapped.map((w) => w.length)) * LINE + 2 * PAD;
    if (y - height < FLOOR) {
      page = doc.addPage([W, H]);
      y = drawContinuationHeader({
        page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M,
        firmName: firm.name, title: `Daily attendance report - ${showDay(report.date)}`, primary,
      });
      columnHeads();
    }
    let x = M;
    wrapped.forEach((rows, i) => {
      const color = i === 1 && !l.present && (l.status === "Absent" || l.status === "Not marked") ? RED : INK;
      rows.forEach((row, n) => page.drawText(row, { x: x + PAD, y: y - PAD - SIZE - n * LINE, size: SIZE, font, color }));
      x += COLUMNS[i].width;
    });
    y -= height;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: RULE });
  }
  if (!report.lines.length) text("No team member to show for this day.", M + PAD, y - 14, { color: SLATE });

  drawPageNumbers(doc, font, W, M - 14);
  return Buffer.from(await doc.save());
}
