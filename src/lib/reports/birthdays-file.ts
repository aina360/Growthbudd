/**
 * The Birthday report as a file: Excel, or a PDF (A4) on the firm's letterhead.
 * Columns the viewer's licence hides are left out of both.
 */

import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import * as XLSX from "xlsx";
import { embedLogo, hexToRgb } from "@/lib/finance/valuation-pdf";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { drawContinuationHeader, drawPageNumbers, drawReportHeader } from "@/lib/pdf/report-header";
import { wrap } from "@/lib/tasks/daily-report/render";
import { showDob } from "./birthdays-core";
import type { BirthdayList, BirthdayRow } from "./birthdays";

export type BirthdayFirm = {
  name: string;
  arn: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
};

type Column = { title: string; width: number; value: (r: BirthdayRow) => string };

/** Widths add up to the text width of an A4 page (523 points). */
function columnsOf({ show }: BirthdayList): Column[] {
  const cols: Column[] = [
    { title: "Name", width: 0, value: (r) => r.name },
    ...(show.mobile ? [{ title: "Mobile", width: 68, value: (r: BirthdayRow) => r.mobile ?? "" }] : []),
    ...(show.email ? [{ title: "Email", width: 150, value: (r: BirthdayRow) => r.email ?? "" }] : []),
    { title: show.year ? "Date of Birth" : "Birthday", width: 72, value: (r) => showDob(r.dob, show.year) },
    { title: "CFE", width: 92, value: (r) => r.cfe ?? "" },
  ];
  cols[0].width = 523 - cols.reduce((n, c) => n + c.width, 0);
  return cols;
}

export function birthdayAoa(list: BirthdayList): string[][] {
  const cols = columnsOf(list);
  return [cols.map((c) => c.title), ...list.rows.map((r) => cols.map((c) => c.value(r)))];
}

export function birthdayXlsx(list: BirthdayList): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(birthdayAoa(list));
  sheet["!cols"] = columnsOf(list).map((c) => ({ wch: Math.round(c.width / 5) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Birthdays");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const W = 595.28;
const H = 841.89;
const M = 36;
const FLOOR = M + 16;
const SIZE = 9;
const LINE = 11.5;
const PAD = 5;
const INK = rgb(0.09, 0.12, 0.2);
const SLATE = rgb(0.42, 0.47, 0.55);
const RULE = rgb(0.88, 0.9, 0.93);
const BAND = rgb(0.95, 0.96, 0.98);
const ACCENT = rgb(0.05, 0.65, 0.91);

export async function renderBirthdayPdf(
  list: BirthdayList,
  firm: BirthdayFirm,
  subtitles: string[],
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const { font, bold, rupeeOk } = await embedPdfFonts(doc);
  const clean = (s: string) => (rupeeOk ? s.replace(/[\u0000-\u001f\u007f]+/g, " ") : pdfSanitize(s) || "-");
  const primary = hexToRgb(firm.primaryColor);
  const secondary = firm.secondaryColor ? hexToRgb(firm.secondaryColor) : ACCENT;
  const logo = await embedLogo(doc, firm.logoUrl);
  const columns = columnsOf(list);

  let page: PDFPage = doc.addPage([W, H]);
  let y = drawReportHeader({
    page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, logo, firmName: firm.name,
    title: "CLIENT BIRTHDAYS", subtitles, arn: firm.arn, primary, secondary,
  });

  const columnHeads = () => {
    page.drawRectangle({ x: M, y: y - 20, width: W - 2 * M, height: 20, color: BAND });
    let x = M;
    for (const c of columns) {
      page.drawText(c.title, { x: x + PAD, y: y - 13, size: SIZE, font: bold, color: SLATE });
      x += c.width;
    }
    y -= 20;
  };

  if (!list.rows.length) {
    page.drawText("No client has a birthday in this period.", { x: M, y: y - 12, size: 10, font, color: SLATE });
  } else {
    columnHeads();
    for (const r of list.rows) {
      const cells = columns.map((c) => {
        const value = c.value(r);
        return wrap(value ? clean(value) : "-", font, SIZE, c.width - 2 * PAD);
      });
      const height = Math.max(...cells.map((l) => l.length)) * LINE + 2 * PAD;
      if (y - height < FLOOR) {
        page = doc.addPage([W, H]);
        y = drawContinuationHeader({
          page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M,
          firmName: firm.name, title: "Client birthdays", primary,
        });
        columnHeads();
      }
      let x = M;
      cells.forEach((lines, i) => {
        lines.forEach((l, n) => page.drawText(l, { x: x + PAD, y: y - PAD - SIZE - n * LINE, size: SIZE, font, color: INK }));
        x += columns[i].width;
      });
      y -= height;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: RULE });
    }
  }

  drawPageNumbers(doc, font, W, M - 14);
  return Buffer.from(await doc.save());
}
