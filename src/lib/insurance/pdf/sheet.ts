/**
 * The page every insurance PDF is drawn on (request, comparison, motor
 * quotation, quotation, claim bill sheet): the firm's insurance letterhead,
 * a title band, headed groups of label and value, chips, tables and notes.
 * The look follows the documents the We Care team already sends from WCA.
 */

import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { embedLogo } from "@/lib/finance/valuation-pdf";
import { embedPdfFonts, pdfSanitize } from "@/lib/pdf/fonts";
import { wrap } from "@/lib/tasks/daily-report/render";
import type { Letterhead } from "./letterhead";

const hex = (h: string): RGB => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
export const C = {
  ink: hex("10161f"), body: hex("1a2230"), soft: hex("47536a"), faint: hex("6b7789"), rule: hex("c9d3df"), hair: hex("dce3ec"), white: hex("ffffff"),
  blue: hex("1b6fb0"), navy: hex("24344a"), deep: hex("0e3a5f"), orange: hex("e9531e"), band: hex("eef4fa"), label: hex("dce8f6"), head: hex("f4f7fb"),
  green: hex("16874e"), greenSoft: hex("d9f2e4"), red: hex("c0342a"), yellow: hex("fff6c2"), yellowLine: hex("e4d477"), best: hex("e3f7ec"), pick: hex("fff7ef"), note: hex("f7f9fc"),
};

const W = 595.28, H = 841.89, M = 39.7, FLOOR = 46;
export const PAGE_WIDTH = W - 2 * M;

export type Run = string | { b: string };
export type Cell = {
  text: string; bold?: boolean; color?: RGB; fill?: RGB; align?: "left" | "center" | "right"; size?: number; span?: number;
  /** Small lines under the text (a plan, RECOMMENDED, LOWEST). */
  sub?: string; subColor?: RGB; subBold?: boolean;
};
export type Row = Array<Cell | string>;

export class Sheet {
  private page!: PDFPage;
  private y = 0;
  private constructor(private doc: PDFDocument, private font: PDFFont, private bold: PDFFont, private rupeeOk: boolean, private logo: PDFImage | null, private head: Letterhead) {}

  static async open(head: Letterhead, title: string): Promise<Sheet> {
    const doc = await PDFDocument.create(), { font, bold, rupeeOk } = await embedPdfFonts(doc);
    const s = new Sheet(doc, font, bold, rupeeOk, await logoOf(doc, head), head);
    doc.setTitle(title);
    s.newPage();
    return s;
  }

  private newPage() { this.page = this.doc.addPage([W, H]); this.y = H - M; }
  private room(h: number) { if (this.y - h < FLOOR) this.newPage(); }
  private clean(s: string) { return this.rupeeOk ? s.replace(/[\u0000-\u001f\u007f]+/g, " ") : pdfSanitize(s); }
  private put(s: string, x: number, y: number, size: number, bold = false, color: RGB = C.body) { this.page.drawText(s, { x, y, size, font: bold ? this.bold : this.font, color }); }
  private width(s: string, size: number, bold = false) { return (bold ? this.bold : this.font).widthOfTextAtSize(s, size); }
  private lines(s: string, size: number, width: number, bold = false) { return this.clean(s).trim() ? wrap(this.clean(s), bold ? this.bold : this.font, size, width) : [""]; }
  private box(x: number, y: number, width: number, height: number, fill?: RGB, border?: RGB) {
    this.page.drawRectangle({ x, y, width, height, ...(fill ? { color: fill } : {}), ...(border ? { borderColor: border, borderWidth: 0.6 } : {}) });
  }
  space(h: number) { this.y -= h; }
  /** The next `h` points stay on one page. */
  keep(h: number) { this.room(h); }

  private drawLogo(x: number, maxW: number, maxH: number, right = false): number {
    if (!this.logo) {
      const name = this.lines(this.head.name, 14, maxW, true);
      name.forEach((l, i) => this.put(l, right ? x - this.width(l, 14, true) : x, this.y - 13 - i * 17, 14, true, C.blue));
      return name.length * 17 + 2;
    }
    const k = Math.min(maxW / this.logo.width, maxH / this.logo.height), w = this.logo.width * k, h = this.logo.height * k;
    this.page.drawImage(this.logo, { x: right ? x - w : x, y: this.y - h, width: w, height: h });
    return h + 6;
  }

  /** Logo and address on the left, the desk's phone and mail on the right, a blue rule under both. */
  letterhead(desk?: string) {
    let left = this.drawLogo(M, 190, 44), right = 0;
    for (const l of this.head.address ? this.lines(this.head.address, 7.5, 290) : []) { this.put(l, M, this.y - left - 7, 7.5, false, C.faint); left += 10.5; }
    const line = (s: string, bold = false, color: RGB = C.faint) => { const t = this.clean(s); this.put(t, W - M - this.width(t, 8, bold), this.y - right - 8, 8, bold, color); right += 12; };
    if (desk) line(desk, true, C.orange);
    if (this.head.phone) line(this.head.phone);
    if (this.head.email) line(this.head.email);
    this.y -= Math.max(left, right) + 7;
    this.page.drawRectangle({ x: M, y: this.y, width: PAGE_WIDTH, height: 2.2, color: C.blue });
    this.y -= 14;
  }

  /** The motor quotation's own head: its title on the left, the logo on the right. */
  bigTitle(title: string) {
    const h = this.drawLogo(W - M, 160, 46, true);
    this.put(this.clean(title), M, this.y - 24, 17, true, C.blue);
    this.y -= Math.max(h, 34) + 8;
  }

  titleBand(title: string, meta: string[]) {
    const size = 11.5, head = this.lines(title.toUpperCase(), size, PAGE_WIDTH - 200, true), h = Math.max(head.length * 14, meta.length * 11) + 14;
    this.box(M, this.y - h, PAGE_WIDTH, h, C.band);
    this.box(M, this.y - h, 3, h, C.orange);
    head.forEach((l, i) => this.put(l, M + 12, this.y - 17 - i * 14, size, true, C.ink));
    meta.forEach((m, i) => { const t = this.clean(m); this.put(t, W - M - 10 - this.width(t, 8, i === 0), this.y - 15 - i * 11, 8, i === 0, i === 0 ? C.ink : C.soft); });
    this.y -= h + 6;
  }

  section(title: string, keep = 40) {
    this.room(24 + keep);
    this.y -= 8;
    this.put(this.clean(title.toUpperCase()), M, this.y - 8, 8, true, C.blue);
    this.page.drawLine({ start: { x: M, y: this.y - 13 }, end: { x: W - M, y: this.y - 13 }, thickness: 0.7, color: C.hair });
    this.y -= 19;
  }

  /** Label over value, three to a row; blank values are left out. */
  facts(pairs: Array<[string, string | null | undefined]>, across = 3) {
    const list = pairs.filter((p): p is [string, string] => !!p[1]?.trim()), gap = 14, w = (PAGE_WIDTH - gap * (across - 1)) / across;
    for (let i = 0; i < list.length; i += across) {
      const row = list.slice(i, i + across).map(([k, v]) => ({ k: this.lines(k.toUpperCase(), 6.6, w, true), v: this.lines(v, 8.8, w, true) }));
      const h = Math.max(...row.map((c) => c.k.length * 8.5 + c.v.length * 11.5)) + 6;
      this.room(h);
      row.forEach((c, j) => {
        const x = M + j * (w + gap);
        c.k.forEach((l, n) => this.put(l, x, this.y - 7 - n * 8.5, 6.6, true, C.faint));
        c.v.forEach((l, n) => this.put(l, x, this.y - 7 - c.k.length * 8.5 - 2 - n * 11.5, 8.8, true, C.ink));
      });
      this.y -= h;
    }
  }

  chips(labels: string[]) {
    let x = M;
    this.room(18);
    for (const raw of labels) {
      const t = this.lines(raw, 7.8, PAGE_WIDTH - 14, true)[0], w = this.width(t, 7.8, true) + 13;
      if (x + w > W - M && x > M) { x = M; this.y -= 19; this.room(18); }
      this.box(x, this.y - 15, w, 15, C.band, hex("cfe0f0"));
      this.put(t, x + 6.5, this.y - 10.3, 7.8, true, hex("124d80"));
      x += w + 5;
    }
    this.y -= 22;
  }

  /** A solid bar over a table, as on the motor quotation. */
  bar(title: string, color: RGB = C.blue, keep = 40) {
    this.room(24 + keep);
    this.y -= 6;
    this.box(M, this.y - 17, PAGE_WIDTH, 17, color);
    this.put(this.clean(title.toUpperCase()), M + 7, this.y - 12.2, 9.4, true, C.white);
    this.y -= 17;
  }

  /** `shares` are the columns' widths against each other. The head is drawn again on a new page. */
  table(shares: number[], rows: Row[], opts: { head?: Row; size?: number; pad?: number; border?: RGB } = {}) {
    const total = shares.reduce((a, b) => a + b, 0), widths = shares.map((s) => (s / total) * PAGE_WIDTH), base = opts.size ?? 8.4, pad = opts.pad ?? 4, border = opts.border ?? C.rule;
    const measure = (row: Row) => {
      let col = 0;
      const cells = row.map((raw) => {
        const c: Cell = typeof raw === "string" ? { text: raw } : raw, span = c.span ?? 1, at = col, width = widths.slice(at, at + span).reduce((a, b) => a + b, 0), size = c.size ?? base;
        col += span;
        return { c, x: M + widths.slice(0, at).reduce((a, b) => a + b, 0), width, size, text: this.lines(c.text, size, width - 9, c.bold), sub: c.sub ? c.sub.split("\n").flatMap((l) => this.lines(l, 6.4, width - 7, c.subBold !== false)) : [] };
      });
      return { cells, h: Math.max(...cells.map((k) => k.text.length * k.size * 1.28 + k.sub.length * 8.2)) + pad * 2 };
    };
    const draw = ({ cells, h }: ReturnType<typeof measure>) => {
      for (const { c, x, width, size, text, sub } of cells) {
        this.box(x, this.y - h, width, h, c.fill ?? C.white, border);
        const tall = text.length * size * 1.28 + sub.length * 8.2, top = this.y - (h - tall) / 2, place = (w: number) => (c.align === "right" ? x + width - 5 - w : c.align === "center" ? x + (width - w) / 2 : x + 5);
        text.forEach((l, i) => this.put(l, place(this.width(l, size, c.bold)), top - size - i * size * 1.28, size, c.bold, c.color ?? C.body));
        sub.forEach((l, i) => this.put(l, place(this.width(l, 6.4, c.subBold !== false)), top - text.length * size * 1.28 - 6.6 - i * 8.2, 6.4, c.subBold !== false, c.subColor ?? c.color ?? C.soft));
      }
      this.y -= h;
    };
    const head = opts.head ? measure(opts.head) : null, body = rows.map(measure);
    if (head) { this.room(head.h + (body[0]?.h ?? 0)); draw(head); }
    for (const r of body) {
      if (this.y - r.h < FLOOR) { this.newPage(); if (head) draw(head); }
      draw(r);
    }
  }

  private flow(runs: Run[], size: number, width: number): Array<Array<{ t: string; b: boolean; x: number }>> {
    const out: Array<Array<{ t: string; b: boolean; x: number }>> = [[]];
    let x = 0;
    for (const r of runs) {
      const b = typeof r !== "string", raw = this.clean(typeof r === "string" ? r : r.b);
      for (const word of raw.split(/(\s+)/)) {
        if (!word) continue;
        const t = /^\s+$/.test(word) ? " " : word;
        for (const piece of this.width(t, size, b) > width ? this.lines(t, size, width, b) : [t]) {
          const w = this.width(piece, size, b);
          if (x + w > width && x > 0) { out.push([]); x = 0; }
          if (piece === " " && x === 0) continue;
          out[out.length - 1].push({ t: piece, b, x });
          x += w;
        }
      }
    }
    return out;
  }

  /** A shaded paragraph; `side` draws a coloured edge. */
  note(runs: Run[], opts: { fill?: RGB; border?: RGB; side?: RGB } = {}) {
    const size = 8.2, lines = this.flow(runs, size, PAGE_WIDTH - 20), h = lines.length * 12.2 + 13;
    this.room(h + 8);
    this.y -= 8;
    this.box(M, this.y - h, PAGE_WIDTH, h, opts.fill ?? C.note, opts.border ?? C.hair);
    if (opts.side) this.box(M, this.y - h, 2.6, h, opts.side);
    lines.forEach((l, i) => l.forEach((p) => this.put(p.t, M + 10 + p.x, this.y - 14.5 - i * 12.2, size, p.b, p.b ? C.ink : C.soft)));
    this.y -= h;
  }

  paragraph(runs: Run[], size = 8.6, color: RGB = C.body) {
    for (const l of this.flow(runs, size, PAGE_WIDTH)) {
      this.room(size * 1.5);
      l.forEach((p) => this.put(p.t, M + p.x, this.y - size, size, p.b, p.b ? C.ink : color));
      this.y -= size * 1.5;
    }
  }

  /** One centred line across the page: how long the quotation stands. */
  strip(text: string, fill: RGB = C.yellow, border: RGB = C.yellowLine) {
    const lines = this.lines(text, 8.6, PAGE_WIDTH - 16, true), h = lines.length * 12 + 10;
    this.room(h + 8);
    this.y -= 8;
    this.box(M, this.y - h, PAGE_WIDTH, h, fill, border);
    lines.forEach((l, i) => this.put(l, M + (PAGE_WIDTH - this.width(l, 8.6, true)) / 2, this.y - 14 - i * 12, 8.6, true, C.ink));
    this.y -= h;
  }

  /** The firm's name on the left, the day on the right, and the page number when there are several. */
  async close(left: string, right: string): Promise<Buffer> {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => {
      p.drawLine({ start: { x: M, y: 36 }, end: { x: W - M, y: 36 }, thickness: 0.6, color: C.hair });
      const l = this.clean(left), r = this.clean(pages.length > 1 ? `${right}, page ${i + 1} of ${pages.length}` : right);
      p.drawText(l, { x: M, y: 25, size: 7, font: this.font, color: C.faint });
      p.drawText(r, { x: W - M - this.width(r, 7), y: 25, size: 7, font: this.font, color: C.faint });
    });
    return Buffer.from(await this.doc.save());
  }
}

/** The insurance logo kept with the letterhead, else the firm's own. */
async function logoOf(doc: PDFDocument, head: Letterhead): Promise<PDFImage | null> {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(head.logo ?? "");
  if (!m) return embedLogo(doc, head.firmLogoUrl);
  try {
    const bytes = Buffer.from(m[2], "base64");
    return m[1] === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    return embedLogo(doc, head.firmLogoUrl);
  }
}
