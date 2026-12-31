/**
 * A small page layout for the RFQ and quotation PDFs: text with bold parts,
 * tables, grids and boxes on A4, breaking onto a new page where a block does
 * not fit. Sizes are CSS pixels, as in the documents these follow.
 */

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import { embedPdfFonts } from "@/lib/pdf/fonts";

const PT = 0.75;
export const hex = (v: string): RGB => {
  const s = v.replace("#", ""), at = (i: number) => parseInt(s.slice(i, i + 2), 16) / 255;
  return rgb(at(0), at(2), at(4));
};

export type Run = { t: string; b?: boolean; c?: string; size?: number };
export type Text = string | Run | Array<string | Run>;
type Style = { size: number; color?: string; bold?: boolean; align?: "left" | "center" | "right"; lead?: number; spacing?: number };
export type Cell = { text: Text; bg?: string; color?: string; bold?: boolean; align?: Style["align"]; size?: number; span?: number; under?: Run };
export type TableRow = { cells: Cell[]; head?: boolean };

const runs = (t: Text): Run[] => (Array.isArray(t) ? t : [t]).map((x) => (typeof x === "string" ? { t: x } : x));
type Piece = { t: string; font: PDFFont; size: number; color?: string; w: number };
type Line = { pieces: Piece[]; w: number };

export class Sheet {
  private page!: PDFPage;
  /** From the top of the page. */
  y = 0;
  readonly left: number;
  readonly width: number;
  private readonly w: number;
  private readonly h: number;
  private readonly widths = new Map<PDFFont, Map<string, number>>();
  private readonly signs = new Map<PDFFont, Set<number>>();

  private constructor(readonly doc: PDFDocument, private readonly font: PDFFont, private readonly bold: PDFFont, private readonly wide: { font: PDFFont; bold: PDFFont }, landscape: boolean, private readonly margin = 53) {
    this.w = landscape ? 1122.5 : 793.7; this.h = landscape ? 793.7 : 1122.5;
    this.left = margin; this.width = this.w - 2 * margin;
    this.newPage();
  }

  /** The signs the plain face lacks (₹, ✓) come from the wider one. */
  static async make(title: string, landscape = false): Promise<Sheet> {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    const [font, bold, wide] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), await embedPdfFonts(doc)];
    return new Sheet(doc, font, bold, wide, landscape);
  }

  async image(bytes: Uint8Array): Promise<PDFImage | null> {
    try { return bytes[0] === 0x89 ? await this.doc.embedPng(bytes) : await this.doc.embedJpg(bytes); } catch { return null; }
  }

  newPage() { this.page = this.doc.addPage([this.w * PT, this.h * PT]); this.y = this.margin; }
  get room() { return this.h - this.margin - this.y; }
  /** A new page when less than this is left on it. */
  need(height: number) { if (height > this.room && this.y > this.margin) this.newPage(); }
  gap(px: number) { this.y += px; }

  /* ── drawing at a place ── */

  rect(x: number, y: number, w: number, h: number, o: { bg?: string; border?: string; width?: number }) {
    this.page.drawRectangle({ x: x * PT, y: (this.h - y - h) * PT, width: w * PT, height: h * PT, ...(o.bg ? { color: hex(o.bg) } : {}), ...(o.border ? { borderColor: hex(o.border), borderWidth: (o.width ?? 1) * PT } : {}) });
  }
  hline(x: number, y: number, w: number, color: string, width = 1) { this.rect(x, y, w, width, { bg: color }); }
  picture(img: PDFImage, x: number, y: number, max: { w: number; h: number }, right = false): { w: number; h: number } {
    const k = Math.min(max.w / img.width, max.h / img.height), w = img.width * k, h = img.height * k;
    this.page.drawImage(img, { x: (right ? x + max.w - w : x) * PT, y: (this.h - y - h) * PT, width: w * PT, height: h * PT });
    return { w, h };
  }

  private has(font: PDFFont, ch: string): boolean {
    let set = this.signs.get(font);
    if (!set) this.signs.set(font, (set = new Set(font.getCharacterSet())));
    return set.has(ch.codePointAt(0)!);
  }
  /** pdf-lib measures with kerning but sets the text without it: add the letters up. */
  private measure(font: PDFFont, text: string, size: number): number {
    let of = this.widths.get(font);
    if (!of) this.widths.set(font, (of = new Map()));
    let sum = 0;
    for (const ch of text) {
      let w = of.get(ch);
      if (w === undefined) of.set(ch, (w = font.widthOfTextAtSize(ch, 1)));
      sum += w;
    }
    return sum * size;
  }
  private pieces(t: Text, s: Style): Piece[] {
    const out: Piece[] = [];
    for (const r of runs(t)) {
      const b = r.b ?? s.bold ?? false, size = r.size ?? s.size, base = b ? this.bold : this.font, wide = b ? this.wide.bold : this.wide.font;
      let part = "", font = base;
      const push = () => { if (part) out.push({ t: part, font, size, color: r.c ?? s.color, w: this.measure(font, part, size) }); part = ""; };
      for (const ch of r.t.replace(/[\t\r]/g, " ").replace(/[\u200b-\u200f\ufeff]/g, "")) {
        const f = ch === "\n" || this.has(base, ch) ? base : wide;
        if (ch === "\n") { push(); out.push({ t: "\n", font: base, size, w: 0 }); continue; }
        // A sign neither face has is left out, not printed as a box.
        if (!this.has(f, ch)) continue;
        if (f !== font) { push(); font = f; }
        part += ch;
        // Each word is its own piece, so that a line can break after it.
        if (ch === " ") push();
      }
      push();
    }
    return out;
  }
  lines(t: Text, width: number, s: Style): Line[] {
    const lines: Line[] = [{ pieces: [], w: 0 }];
    const last = () => lines[lines.length - 1];
    const add = (p: Piece) => { last().pieces.push(p); last().w += p.w; };
    // A word can be several pieces ("(₹)" is in two faces): it stays on one line.
    const words: Piece[][] = [];
    let open = false;
    for (const p of this.pieces(t, s)) {
      if (p.t === "\n" || !open) words.push([p]); else words[words.length - 1].push(p);
      open = p.t !== "\n" && !p.t.endsWith(" ");
    }
    for (const word of words) {
      if (word[0].t === "\n") { lines.push({ pieces: [], w: 0 }); continue; }
      const w = word.reduce((sum, p) => sum + this.measure(p.font, p.t.trimEnd(), p.size), 0);
      if (last().w + w > width + 0.01 && last().pieces.length) lines.push({ pieces: [], w: 0 });
      if (w <= width) { word.forEach(add); continue; }
      // One word longer than the line: cut it.
      for (const p of word) for (const ch of p.t) {
        const cw = this.measure(p.font, ch, p.size), end = last().pieces[last().pieces.length - 1];
        if (last().w + cw > width && last().pieces.length) { lines.push({ pieces: [], w: 0 }); add({ ...p, t: ch, w: cw }); }
        else if (end && end.font === p.font && end.size === p.size && end.color === p.color) { end.t += ch; end.w += cw; last().w += cw; }
        else add({ ...p, t: ch, w: cw });
      }
    }
    return lines;
  }
  private lineHeight(l: Line, s: Style) { return Math.max(s.size, ...l.pieces.map((p) => p.size)) * (s.lead ?? 1.35); }
  heightOf(lines: Line[], s: Style) { return lines.reduce((n, l) => n + this.lineHeight(l, s), 0); }
  drawLines(lines: Line[], x: number, y: number, width: number, s: Style): number {
    for (const l of lines) {
      const lh = this.lineHeight(l, s), size = Math.max(s.size, ...l.pieces.map((p) => p.size));
      const end = l.pieces[l.pieces.length - 1], trail = end ? (end.t.length - end.t.trimEnd().length) * this.measure(end.font, " ", end.size) : 0;
      let at = x + (s.align === "right" ? width - (l.w - trail) : s.align === "center" ? (width - (l.w - trail)) / 2 : 0);
      const base = y + (lh - size) / 2 + size * 0.8;
      for (const p of l.pieces) {
        this.page.drawText(p.t, { x: at * PT, y: (this.h - base) * PT, size: p.size * PT, font: p.font, color: hex(p.color ?? s.color ?? "#1a2230") });
        at += p.w;
      }
      y += lh;
    }
    return y;
  }

  /* ── blocks, one under the other ── */

  text(t: Text, s: Style, x = this.left, width = this.width) {
    const ls = this.lines(t, width, s);
    for (const l of ls) { this.need(this.lineHeight(l, s)); this.y = this.drawLines([l], x, this.y, width, s); }
  }

  /** Text in a box. */
  box(t: Text, s: Style, o: { bg?: string; border?: string; pad: [number, number]; bar?: { color: string; width: number }; x?: number; width?: number }) {
    const [pv, ph] = o.pad, x = o.x ?? this.left, width = o.width ?? this.width, ls = this.lines(t, width - 2 * ph, s), h = this.heightOf(ls, s) + 2 * pv;
    this.need(h);
    this.rect(x, this.y, width, h, o);
    if (o.bar) this.rect(x, this.y, o.bar.width, h, { bg: o.bar.color });
    this.drawLines(ls, x + ph, this.y + pv, width - 2 * ph, s);
    this.y += h;
  }

  /** Small rounded labels in rows. */
  chips(list: string[], s: Style, o: { bg: string; border: string }) {
    let x = this.left;
    const h = s.size * 1.35 + 7;
    this.need(h);
    for (const t of list) {
      const ls = this.lines(t, this.width - 20, { ...s, bold: true }), w = Math.max(...ls.map((l) => l.w)) + 19, tall = this.heightOf(ls, s) + 7;
      if (x + w > this.left + this.width + 0.5 && x > this.left) { x = this.left; this.y += h + 6; this.need(tall); }
      this.rect(x, this.y, w, tall, o);
      this.drawLines(ls, x + 9.5, this.y + 3.5, w, { ...s, bold: true });
      if (ls.length > 1) this.y += tall - h;
      x += w + 6;
    }
    this.y += h;
  }

  /** A bordered table. Heading rows are printed again on every page it runs to. */
  table(rows: TableRow[], cols: number[], o: { border: string; pad: [number, number]; size: number; lead?: number }) {
    const [pv, ph] = o.pad, total = cols.reduce((a, b) => a + b, 0), widths = cols.map((c) => (c / total) * this.width);
    const laid = rows.map((r) => {
      let at = 0;
      const cells = r.cells.map((c) => {
        const width = widths.slice(at, at + (c.span ?? 1)).reduce((a, b) => a + b, 0), x = this.left + widths.slice(0, at).reduce((a, b) => a + b, 0);
        at += c.span ?? 1;
        const s: Style = { size: c.size ?? o.size, color: c.color, bold: c.bold, align: c.align, lead: o.lead };
        const u: Style = { ...s, size: c.under?.size ?? o.size * 0.75, bold: true, color: c.under?.c ?? c.color };
        const ls = this.lines(c.text, width - 2 * ph, s), us = c.under ? this.lines(c.under.t, width - 2 * ph, u) : [];
        return { c, x, width, s, u, ls, us, h: this.heightOf(ls, s) + this.heightOf(us, u) + 2 * pv };
      });
      return { r, cells, h: Math.max(...cells.map((c) => c.h)) };
    });
    const draw = (row: (typeof laid)[number]) => {
      for (const c of row.cells) {
        this.rect(c.x, this.y, c.width, row.h, { bg: c.c.bg, border: o.border });
        const top = this.y + (row.h - (c.h - 2 * pv)) / 2, next = this.drawLines(c.ls, c.x + ph, top, c.width - 2 * ph, c.s);
        this.drawLines(c.us, c.x + ph, next, c.width - 2 * ph, c.u);
      }
      this.y += row.h;
    };
    const heads = laid.filter((r) => r.r.head), headHeight = heads.reduce((n, r) => n + r.h, 0);
    laid.forEach((row, i) => {
      if (row.h > this.room && this.y > this.margin) {
        this.newPage();
        if (!row.r.head && headHeight < this.room / 2) heads.forEach(draw);
      } else if (row.r.head && laid[i + 1] && row.h + laid[i + 1].h > this.room) this.newPage();
      draw(row);
    });
  }

  async done(): Promise<Buffer> { return Buffer.from(await this.doc.save()); }
}
