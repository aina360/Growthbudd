/**
 * One table-report PDF for the client login: letterhead, the client, a table or
 * more with totals, and the notes a reader needs. Same helpers as the valuation
 * statement, so every PDF the firm sends looks alike. Server only.
 */
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { drawContinuationHeader, drawPageNumbers, drawReportHeader } from "@/lib/pdf/report-header";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { embedLogo, hexToRgb, wrapName, type StatementBrand } from "@/lib/finance/valuation-pdf";
import { formatDate } from "@/lib/format";

/** `width`: share of the page. The first column wraps to two lines; the rest are figures and dates, made smaller to fit and never cut. */
export type ReportColumn = { label: string; width: number; right?: boolean };
export type ReportSection = { heading?: string; columns: ReportColumn[]; rows: string[][]; total?: string[]; empty?: string };
export type TableReport = { title: string; subtitles?: string[]; sections: ReportSection[]; notes: string[] };

const INK = rgb(0.06, 0.09, 0.16), SLATE = rgb(0.2, 0.255, 0.333), MUTED = rgb(0.4, 0.46, 0.55);
const LINE = rgb(0.89, 0.91, 0.94), FILL = rgb(0.965, 0.973, 0.984);
const SIZE = 8.5, M = 40, BOTTOM = 78;
const PAGE: [number, number] = [595.28, 841.89]; // A4

export const RISK_NOTE = "Mutual fund investments are subject to market risks. Read all scheme related documents carefully. Past performance is not a guarantee of future returns.";

export async function renderTableReportPdf(args: { report: TableReport; investor: { name: string; pan: string | null }; brand: StatementBrand; generatedAt: Date }): Promise<Buffer> {
  const { report, investor, brand } = args;
  const doc = await PDFDocument.create();
  const { font, bold, rupeeOk } = await embedPdfFonts(doc);
  const san = (s: string) => pdfSanitize(s, rupeeOk);
  const [W, H] = PAGE;
  const usable = W - 2 * M;
  const primary = hexToRgb(brand.primaryColor);
  const firmName = brand.legalName ?? brand.displayName ?? "";
  doc.setTitle(san(`${report.title} - ${investor.name}`));
  doc.setAuthor(san(firmName));

  let page: PDFPage = doc.addPage(PAGE);
  let y = drawReportHeader({
    page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, logo: await embedLogo(doc, brand.logoUrl), firmName,
    title: report.title.toUpperCase(), subtitles: [...(report.subtitles ?? []), `Generated ${formatDate(args.generatedAt)}`], arn: brand.arn,
    primary, secondary: brand.secondaryColor ? hexToRgb(brand.secondaryColor) : primary,
  });
  const put = (s: string, x: number, at: number, size: number, f: PDFFont, color: RGB, right = false) => {
    const t = san(s);
    page.drawText(t, { x: right ? x - f.widthOfTextAtSize(t, size) : x, y: at, size, font: f, color });
  };
  const fit = (s: string, f: PDFFont, size: number, width: number) => {
    const w = f.widthOfTextAtSize(san(s), size);
    return w > width ? (size * width) / w : size;
  };
  const newPage = () => {
    page = doc.addPage(PAGE);
    y = drawContinuationHeader({ page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, firmName, title: report.title, primary });
  };

  put(investor.name, M, y, 13, bold, INK);
  y -= 14;
  if (investor.pan) put(`PAN ${investor.pan}`, M, y, 9, font, SLATE);
  y -= 24;

  for (const s of report.sections) {
    if (y < BOTTOM + 70) newPage();
    if (s.heading) { put(s.heading, M, y, 10.5, bold, primary); y -= 18; }
    if (!s.rows.length) { put(s.empty ?? "Nothing on record.", M, y, 9, font, MUTED); y -= 26; continue; }
    const share = s.columns.reduce((n, c) => n + c.width, 0);
    let x = M;
    const cols = s.columns.map((c) => { const w = (c.width / share) * usable; const at = { ...c, x, w }; x += w; return at; });
    const at = (c: (typeof cols)[number]) => (c.right ? c.x + c.w - 6 : c.x + 6);
    const head = () => {
      page.drawRectangle({ x: M, y: y - 6, width: usable, height: 18, color: FILL });
      for (const c of cols) put(c.label, at(c), y, fit(c.label, bold, 7.5, c.w - 12), bold, SLATE, c.right);
      y -= 20;
    };
    const line = (cells: string[], f: PDFFont) => {
      const name = wrapName(san(cells[0]), f, SIZE, cols[0].w - 12, 2);
      const height = 6 + 11 * name.length;
      if (y - height < BOTTOM) { newPage(); head(); }
      name.forEach((t, n) => put(t, at(cols[0]), y - 11 * n, SIZE, f, INK));
      cells.slice(1).forEach((v, i) => { const c = cols[i + 1]; put(v, at(c), y, fit(v, f, SIZE, c.w - 12), f, INK, c.right); });
      y -= height;
      page.drawLine({ start: { x: M, y: y + 7 }, end: { x: W - M, y: y + 7 }, thickness: 0.5, color: LINE });
      y -= 5;
    };
    head();
    for (const r of s.rows) line(r, font);
    if (s.total) line(s.total, bold);
    y -= 16;
  }

  const notes = [...report.notes, RISK_NOTE].flatMap((n) => [...wrapName(san(n), font, 7.5, usable, 6), ""]);
  if (y - notes.length * 10 < BOTTOM) newPage();
  for (const n of notes) { if (n) put(n, M, y, 7.5, font, MUTED); y -= n ? 10 : 4; }

  const foot = [`${firmName} - AMFI-registered Mutual Fund Distributor`, brand.arn ? `ARN-${brand.arn.replace(/^ARN[-\s]*/i, "")}` : "", brand.phone, brand.email].filter(Boolean).join("  |  ");
  for (const p of doc.getPages()) {
    page = p;
    page.drawLine({ start: { x: M, y: 52 }, end: { x: W - M, y: 52 }, thickness: 0.5, color: LINE });
    put(foot, M, 40, 7, font, MUTED);
  }
  drawPageNumbers(doc, font, W, 26);
  return Buffer.from(await doc.save());
}
