/**
 * The daily task report as a PDF (A4, landscape): the day's tasks team member by team member,
 * then a page totalling them per member, then a last page of everything still pending.
 */

import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { drawContinuationHeader, drawPageNumbers, drawReportHeader } from "@/lib/pdf/report-header";
import { embedLogo, hexToRgb } from "@/lib/finance/valuation-pdf";
import { indiaDay, showDay, type ReportLine } from "./core";
import type { DailyReportData } from "./load";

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
const GREEN = rgb(0.09, 0.45, 0.24);
const ACCENT = rgb(0.05, 0.65, 0.91);

type Column = { title: string; width: number; right?: boolean };
type Cell = { text: string; color?: ReturnType<typeof rgb>; bold?: boolean };

const TASK_COLUMNS: Column[] = [
  { title: "Task name", width: 281 },
  { title: "Assigned date", width: 80 },
  { title: "Due date", width: 72 },
  { title: "Assigned by", width: 108 },
  { title: "Assigned to", width: 108 },
  { title: "Status", width: 120 },
];
const SUMMARY_COLUMNS: Column[] = [
  { title: "Team member", width: 289 },
  { title: "Assigned by them", width: 120, right: true },
  { title: "Assigned to them", width: 120, right: true },
  { title: "Completed", width: 120, right: true },
  { title: "Pending", width: 120, right: true },
];
const PENDING_COLUMNS: Column[] = [
  { title: "Team member", width: 409 },
  { title: "Pending tasks", width: 120, right: true },
  { title: "Of which overdue", width: 120, right: true },
  { title: "Oldest due date", width: 120, right: true },
];

/** Lines of at most `width` points; a word longer than that is cut where it has to be. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of word) {
      if (font.widthOfTextAtSize(line + ch, size) > width && line) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : ["—"];
}

export async function renderDailyReportPdf(data: DailyReportData, now: Date = new Date()): Promise<Buffer> {
  const { report, firm } = data;
  const doc = await PDFDocument.create();
  const { font, bold, rupeeOk } = await embedPdfFonts(doc);
  const clean = (s: string) => (rupeeOk ? s.replace(/[\u0000-\u001f\u007f]+/g, " ") : pdfSanitize(s) || "-");
  const primary = hexToRgb(firm.primaryColor);
  const secondary = firm.secondaryColor ? hexToRgb(firm.secondaryColor) : ACCENT;
  const logo = await embedLogo(doc, firm.logoUrl);
  const title = "DAILY TASK REPORT";
  const generated = `${showDay(indiaDay(now))}, ${now.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}`;

  let page: PDFPage = doc.addPage([W, H]);
  let y = drawReportHeader({
    page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, logo, firmName: firm.name,
    title, subtitles: [`Tasks of ${showDay(report.date)}`, `Generated ${generated}`], arn: firm.arn, primary, secondary,
  });

  const newPage = () => {
    page = doc.addPage([W, H]);
    y = drawContinuationHeader({
      page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M,
      firmName: firm.name, title: `Daily task report - ${showDay(report.date)}`, primary,
    });
  };

  const text = (s: string, x: number, at: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb> } = {}) =>
    page.drawText(clean(s), { x, y: at, size: opts.size ?? SIZE, font: opts.bold ? bold : font, color: opts.color ?? INK });

  const heading = (s: string, note: string) => {
    text(s, M, y - 12, { size: 12, bold: true });
    if (note) text(note, M + bold.widthOfTextAtSize(clean(s), 12) + 10, y - 12, { color: SLATE });
    y -= 22;
  };

  const columnHeads = (columns: Column[]) => {
    page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: BAND });
    let x = M;
    for (const c of columns) {
      const s = c.title;
      text(s, c.right ? x + c.width - PAD - bold.widthOfTextAtSize(s, SIZE) : x + PAD, y - 13, { bold: true, color: SLATE });
      x += c.width;
    }
    y -= 20;
  };

  const measure = (columns: Column[], cells: Cell[]) =>
    cells.map((c, i) => wrap(clean(c.text), c.bold ? bold : font, SIZE, columns[i].width - 2 * PAD));

  const drawRow = (columns: Column[], cells: Cell[], wrapped: string[][], height: number) => {
    let x = M;
    wrapped.forEach((lines, i) => {
      const c = cells[i];
      const f = c.bold ? bold : font;
      lines.forEach((l, n) => {
        const at = columns[i].right ? x + columns[i].width - PAD - f.widthOfTextAtSize(l, SIZE) : x + PAD;
        page.drawText(l, { x: at, y: y - PAD - SIZE - n * LINE, size: SIZE, font: f, color: c.color ?? INK });
      });
      x += columns[i].width;
    });
    y -= height;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: RULE });
  };

  /** A table that carries its heading and column titles onto each page it needs. */
  const table = (columns: Column[], rows: Cell[][], head: { title: string; note: string }) => {
    const measured = rows.map((cells) => {
      const wrapped = measure(columns, cells);
      return { cells, wrapped, height: Math.max(...wrapped.map((l) => l.length)) * LINE + 2 * PAD };
    });
    // Never leave a heading at the foot of a page without its first row.
    if (y - 22 - 20 - (measured[0]?.height ?? 0) < FLOOR) newPage();
    heading(head.title, head.note);
    columnHeads(columns);
    for (const r of measured) {
      if (y - r.height < FLOOR) {
        newPage();
        heading(head.title, "(continued)");
        columnHeads(columns);
      }
      drawRow(columns, r.cells, r.wrapped, r.height);
    }
  };

  const completed = report.sections.reduce((n, s) => n + s.completed, 0);
  text(
    report.totalTasks
      ? `${report.totalTasks} task${report.totalTasks === 1 ? "" : "s"} assigned, due, completed or worked on · ${completed} completed · ${report.totalTasks - completed} pending`
      : "No task was assigned, due, completed or worked on this day.",
    M, y - 4, { size: 9.5, color: SLATE },
  );
  y -= 20;

  const taskRow = (l: ReportLine): Cell[] => [
    { text: l.title },
    { text: showDay(l.assignedOn) },
    { text: showDay(l.dueOn), color: l.late ? RED : undefined },
    { text: l.assignedBy },
    { text: l.assignedTo },
    { text: l.status, color: l.completed ? GREEN : l.late ? RED : undefined },
  ];
  for (const s of report.sections) {
    table(TASK_COLUMNS, s.lines.map(taskRow), {
      title: s.name,
      note: `${s.lines.length} task${s.lines.length === 1 ? "" : "s"} · ${s.completed} completed · ${s.pending} pending`,
    });
    y -= 14;
  }

  // ── Per team member, for the day ──
  newPage();
  const summaryCells = (r: (typeof report.summary)[number], strong = false): Cell[] =>
    [r.name, r.assignedBy, r.assignedTo, r.completed, r.pending].map((v) => ({ text: String(v), bold: strong }));
  table(
    SUMMARY_COLUMNS,
    [...report.summary.map((r) => summaryCells(r)), summaryCells(report.summaryTotal, true)],
    { title: "Team summary", note: `Tasks of ${showDay(report.date)}` },
  );

  // ── Everything still open ──
  newPage();
  const pendingCells = (r: (typeof report.pending)[number], strong = false): Cell[] => [
    { text: r.name, bold: strong },
    { text: String(r.pending), bold: strong },
    { text: String(r.overdue), bold: strong, color: r.overdue ? RED : undefined },
    { text: showDay(r.oldestDueOn), bold: strong },
  ];
  table(
    PENDING_COLUMNS,
    [...report.pending.map((r) => pendingCells(r)), pendingCells(report.pendingTotal, true)],
    { title: "Overall pending tasks", note: `All open tasks, whatever day they were given · as on ${generated}` },
  );

  drawPageNumbers(doc, font, W, M - 14);
  return Buffer.from(await doc.save());
}
