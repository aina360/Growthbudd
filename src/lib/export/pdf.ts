/**
 * A module's export as a PDF report (A4 landscape): the firm's letterhead, what
 * the file covers, a total by type where the module gives one, then the chosen
 * fields as a table. More fields than can sit side by side at a readable size
 * print as one block per record instead. No field is dropped and no text is cut.
 */

import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { drawContinuationHeader, drawPageNumbers, drawReportHeader } from "@/lib/pdf/report-header";
import { embedLogo, hexToRgb } from "@/lib/finance/valuation-pdf";
import { wrap } from "@/lib/tasks/daily-report/render";
import { showDay } from "./helpers";
import type { ExportKind } from "./types";

/** More rows than this is a spreadsheet's job: laying out text holds the web server while it runs. */
export const PDF_MAX_ROWS = 2000;

export type PdfColumn = { label: string; kind?: ExportKind };
export type PdfBreakdownRow = { label: string; count: number; amount: number };

export type ExportPdfInput = {
  title: string;
  firm: { name: string; arn: string | null; logoUrl: string | null; primaryColor: string | null; secondaryColor: string | null };
  /** Lines under the title: period, counts, when it was made. */
  subtitles: string[];
  filters: string[];
  /** What the line of filters is called, when they are not filters. */
  filtersLabel?: string;
  columns: PdfColumn[];
  /** One array per row, in column order, as the spreadsheet gets them. */
  rows: unknown[][];
  breakdown?: { label: string; rows: PdfBreakdownRow[] } | null;
};

const W = 841.89;
const H = 595.28;
const M = 30;
const FLOOR = M + 14;
const PAD = 4;
/** The sizes a table is tried at before it becomes one block per record. */
const TABLE_SIZES = [8.5, 7.5];
/** A column wanting no more than this is not squeezed to widen a long one. */
const SHORT_COLUMN = 75;

const INK = rgb(0.09, 0.12, 0.2);
const SLATE = rgb(0.42, 0.47, 0.55);
const RULE = rgb(0.88, 0.9, 0.93);
const BAND = rgb(0.95, 0.96, 0.98);
const ACCENT = rgb(0.05, 0.65, 0.91);

export function money(n: number, rupeeOk = true): string {
  const digits = Number.isInteger(n) ? 0 : 2;
  const s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}${rupeeOk ? "₹" : "Rs "}${s}`;
}

/** A spreadsheet value as a person reads it; blank is "—". */
export function pdfValue(v: unknown, kind: ExportKind | undefined, rupeeOk = true): string {
  if (v == null || v === "") return "—";
  if (kind === "money") return money(Number(v), rupeeOk);
  if (kind === "number") return Number(v).toLocaleString("en-IN", { maximumFractionDigits: 4 });
  const s = String(v);
  if (kind === "date") return showDay(s);
  if (kind === "datetime") return s.length > 10 ? `${showDay(s.slice(0, 10))}, ${s.slice(11, 16)}` : showDay(s);
  return s;
}

/** Rows totalled by type, largest first. A row with no amount counts for nothing. */
export function breakdownOf(rows: { label: unknown; amount: unknown }[]): PdfBreakdownRow[] {
  const by = new Map<string, PdfBreakdownRow>();
  for (const r of rows) {
    if (r.amount == null || r.amount === "") continue;
    const label = String(r.label ?? "").trim() || "Others";
    const row = by.get(label) ?? { label, count: 0, amount: 0 };
    row.count += 1;
    row.amount += Number(r.amount) || 0;
    by.set(label, row);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
}

/**
 * Widths filling `usable`, never under what each column needs. Short columns
 * (dates, names, statuses) get all they want first; what is left goes to the long
 * ones in proportion to how much more they want. Null when the needs alone do
 * not fit.
 */
export function columnWidths(need: number[], want: number[], usable: number): number[] | null {
  const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
  if (sum(need) > usable) return null;
  const wanted = sum(want);
  if (wanted <= usable) return want.map((w) => (w / wanted) * usable);
  const upTo = (level: number) => need.map((n, i) => Math.min(want[i], Math.max(n, level)));
  let low = 0;
  let high = SHORT_COLUMN;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (sum(upTo(mid)) > usable) high = mid;
    else low = mid;
  }
  const base = upTo(low);
  const more = wanted - sum(base);
  const spare = more > 0 ? (usable - sum(base)) / more : 0;
  return base.map((w, i) => w + (want[i] - w) * spare);
}

/**
 * A list repeats the same names, dates and statuses on row after row, and
 * measuring and encoding text is most of the cost of a long report: do each once.
 */
function remember(font: PDFFont): PDFFont {
  const widths = new Map<string, number>();
  const codes = new Map<string, ReturnType<PDFFont["encodeText"]>>();
  const width = font.widthOfTextAtSize.bind(font);
  const encode = font.encodeText.bind(font);
  font.widthOfTextAtSize = (text, size) => {
    let at1 = widths.get(text);
    if (at1 === undefined) widths.set(text, (at1 = width(text, 1)));
    return at1 * size;
  };
  font.encodeText = (text) => {
    let code = codes.get(text);
    if (code === undefined) codes.set(text, (code = encode(text)));
    return code;
  };
  return font;
}

type Line = { text: string; font: PDFFont; size: number; color: typeof INK };
type Cell = { lines: Line[]; right?: boolean };
type CellStyle = { bold?: boolean; color?: typeof INK; right?: boolean };

export async function renderExportPdf(input: ExportPdfInput): Promise<Buffer> {
  const { columns, firm } = input;
  const doc = await PDFDocument.create();
  const fonts = await embedPdfFonts(doc);
  const font = remember(fonts.font);
  const bold = remember(fonts.bold);
  const { rupeeOk } = fonts;
  const clean = (s: string) => (rupeeOk ? s.replace(/[\u0000-\u001f\u007f]+/g, " ") : pdfSanitize(s) || "-");
  const primary = hexToRgb(firm.primaryColor);
  const secondary = firm.secondaryColor ? hexToRgb(firm.secondaryColor) : ACCENT;
  const logo = await embedLogo(doc, firm.logoUrl);
  const values = input.rows.map((r) => columns.map((c, i) => clean(pdfValue(r[i], c.kind, rupeeOk))));
  const right = columns.map((c) => c.kind === "money" || c.kind === "number");
  const usable = W - 2 * M;

  let page: PDFPage = doc.addPage([W, H]);
  let y = drawReportHeader({
    page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, logo, firmName: firm.name,
    title: input.title, subtitles: input.subtitles, arn: firm.arn, primary, secondary,
  });

  /** Draws what repeats at the top of each new page (the table's column titles). */
  let repeat: () => void = () => {};
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = drawContinuationHeader({
      page, helv: font, bold, pageWidth: W, pageHeight: H, margin: M, firmName: firm.name, title: input.title, primary,
    });
    repeat();
  };

  const cell = (text: string, width: number, size: number, o: CellStyle = {}): Cell => {
    const f = o.bold ? bold : font;
    return {
      lines: wrap(clean(text), f, size, width - 2 * PAD).map((l) => ({ text: l, font: f, size, color: o.color ?? INK })),
      right: o.right,
    };
  };

  /**
   * Cells side by side as one row. A row that fits on a page is never split; a
   * taller one carries on over the next.
   */
  const row = (cells: Cell[], widths: number[], opts: { line: number; band?: boolean; rule?: boolean }) => {
    const across = widths.reduce((n, v) => n + v, 0);
    const total = Math.max(1, ...cells.map((c) => c.lines.length));
    const onOnePage = total * opts.line + 2 * PAD < H - 150;
    let from = 0;
    while (from < total) {
      let fit = Math.floor((y - FLOOR - 2 * PAD) / opts.line);
      if (fit < 1 || (from === 0 && total > fit && onOnePage)) {
        newPage();
        fit = Math.floor((y - FLOOR - 2 * PAD) / opts.line);
      }
      const take = Math.min(fit, total - from);
      const height = take * opts.line + 2 * PAD;
      if (opts.band) page.drawRectangle({ x: M, y: y - height, width: across, height, color: BAND });
      let x = M;
      cells.forEach((c, i) => {
        c.lines.slice(from, from + take).forEach((l, n) => {
          const at = c.right ? x + widths[i] - PAD - l.font.widthOfTextAtSize(l.text, l.size) : x + PAD;
          page.drawText(l.text, { x: at, y: y - PAD - l.size - n * opts.line, size: l.size, font: l.font, color: l.color });
        });
        x += widths[i];
      });
      y -= height;
      if (opts.rule !== false) page.drawLine({ start: { x: M, y }, end: { x: M + across, y }, thickness: 0.6, color: RULE });
      from += take;
    }
  };

  if (input.filters.length) {
    row([cell(`${input.filtersLabel ?? "Filters applied"}: ${input.filters.join("; ")}`, usable, 8.5, { color: SLATE })], [usable], { line: 11, rule: false });
  }

  if (input.breakdown?.rows.length) {
    const widths = [190, 60, 130];
    const line = (texts: string[], o: CellStyle) => texts.map((t, i) => cell(t, widths[i], 8.5, { ...o, right: i > 0 }));
    row(line([input.breakdown.label, "Lines", "Amount"], { bold: true, color: SLATE }), widths, { line: 11, band: true });
    for (const r of input.breakdown.rows) {
      row(line([r.label, String(r.count), money(r.amount, rupeeOk)], {}), widths, { line: 11 });
    }
    y -= 12;
  }

  /** The table's column widths and text size, or null when the fields cannot sit side by side. */
  const layout = (): { widths: number[]; size: number } | null => {
    for (const size of TABLE_SIZES) {
      const need: number[] = [];
      const want: number[] = [];
      columns.forEach((c, i) => {
        // A figure or a date must not break; a long name or note may.
        const whole = right[i] || c.kind === "date";
        let longest = 0;
        let longestWord = 0;
        for (const v of values) {
          longest = Math.max(longest, font.widthOfTextAtSize(v[i], size));
          if (!whole) for (const word of v[i].split(" ")) longestWord = Math.max(longestWord, font.widthOfTextAtSize(word, size));
        }
        const title = clean(c.label);
        const titleWord = Math.max(...title.split(" ").map((word) => bold.widthOfTextAtSize(word, size)));
        // And a long one is not squeezed into a tall thin strip: two or three lines at most.
        need[i] = 2 * PAD + 0.5 + Math.max(titleWord, whole ? longest : Math.max(Math.min(longestWord, 80), Math.min(longest / 2.5, 110)));
        want[i] = Math.max(need[i], 2 * PAD + 0.5 + Math.min(220, Math.max(longest, bold.widthOfTextAtSize(title, size))));
      });
      const widths = columnWidths(need, want, usable);
      if (widths) return { widths, size };
    }
    return null;
  };

  const table = values.length ? layout() : null;
  if (!values.length) {
    row([cell("No records match.", usable, 9, { color: SLATE })], [usable], { line: 12, rule: false });
  } else if (table) {
    const { widths, size } = table;
    const line = size + 2.5;
    const heads = columns.map((c, i) => cell(c.label, widths[i], size, { bold: true, color: SLATE, right: right[i] }));
    const titles = () => row(heads, widths, { line, band: true });
    // Never the column titles alone at the foot of a page.
    if (y - 60 < FLOOR) newPage();
    titles();
    repeat = titles;
    for (const v of values) row(v.map((s, i) => cell(s, widths[i], size, { right: right[i] })), widths, { line });
  } else {
    // One block per record, five fields across, each field's name above its value.
    const across = 5;
    const width = usable / across;
    values.forEach((v, n) => {
      const fields: Cell[][] = [];
      for (let at = 0; at < columns.length; at += across) {
        fields.push(columns.slice(at, at + across).map((c, i) => ({
          lines: [...cell(c.label, width, 7, { color: SLATE }).lines, ...cell(v[at + i], width, 8.5).lines],
        })));
      }
      // A record starts on a new page rather than break across two.
      const height = 12 + 2 * PAD + fields.reduce((h, f) => h + Math.max(...f.map((c) => c.lines.length)) * 10 + 2 * PAD, 0);
      if (y - height < FLOOR && height < H - 150) newPage();
      row([cell(`Record ${n + 1} of ${values.length}`, usable, 9, { bold: true })], [usable], { line: 12, band: true });
      for (const f of fields) row(f, f.map(() => width), { line: 10, rule: false });
      y -= 8;
    });
  }

  drawPageNumbers(doc, font, W, M - 14);
  return Buffer.from(await doc.save());
}
