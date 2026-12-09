/**
 * AINA Academy certificate — a landscape A4 page carrying both the firm (whose
 * person completed the track) and AINA Academy (who set the course). It
 * certifies completed training only; it is not a qualification or a licence.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type CertificateInput = {
  firmName: string;
  firmArn?: string | null;
  personName: string;
  trackTitle: string;
  lessons: number;
  scorePct: number;
  issuedAt: Date;
  code: string;
};

/** Helvetica covers WinAnsi only; anything else (Devanagari, ₹, emoji) would throw. */
function safe(s: string): string {
  return s.normalize("NFKD").replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
}

function fmtDate(d: Date) {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}

export async function renderCertificate(input: CertificateInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`AINA Academy certificate - ${safe(input.trackTitle)}`);
  const W = 841.89, H = 595.28;
  const page = pdf.addPage([W, H]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const serif = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic);

  const ink = rgb(0.1, 0.12, 0.16);
  const muted = rgb(0.42, 0.45, 0.5);
  const brand = rgb(0.13, 0.31, 0.62);
  const gold = rgb(0.75, 0.6, 0.27);

  // Double frame
  page.drawRectangle({ x: 22, y: 22, width: W - 44, height: H - 44, borderColor: brand, borderWidth: 2 });
  page.drawRectangle({ x: 30, y: 30, width: W - 60, height: H - 60, borderColor: gold, borderWidth: 0.8 });

  const center = (text: string, y: number, size: number, font: PDFFont, color = ink) => {
    const t = safe(text);
    const w = font.widthOfTextAtSize(t, size);
    page.drawText(t, { x: (W - w) / 2, y, size, font, color });
  };
  const fit = (text: string, max: number, font: PDFFont, size: number) => {
    let s = size;
    while (s > 12 && font.widthOfTextAtSize(safe(text), s) > max) s -= 1;
    return s;
  };

  // Header: the firm on the left, AINA Academy on the right
  page.drawText(safe(input.firmName), { x: 60, y: H - 78, size: fit(input.firmName, 360, bold, 15), font: bold, color: ink });
  if (input.firmArn) page.drawText(safe(/^arn/i.test(input.firmArn) ? input.firmArn : `ARN ${input.firmArn}`), { x: 60, y: H - 94, size: 9, font: regular, color: muted });
  const aa = "AINA Academy";
  page.drawText(aa, { x: W - 60 - bold.widthOfTextAtSize(aa, 15), y: H - 78, size: 15, font: bold, color: brand });

  center("CERTIFICATE OF COMPLETION", H - 170, 26, bold, brand);
  center("This is to certify that", H - 215, 13, regular, muted);
  center(input.personName, H - 262, fit(input.personName, W - 160, serif, 34), serif, ink);
  center(`of ${input.firmName}`, H - 290, 12, regular, muted);
  center("has completed the AINA Academy track", H - 330, 13, regular, muted);
  center(input.trackTitle, H - 362, fit(input.trackTitle, W - 160, bold, 20), bold, ink);
  center(`${input.lessons} lessons  |  average quiz score ${input.scorePct}%  |  ${fmtDate(input.issuedAt)}`, H - 392, 11, regular, muted);

  // Signature lines
  const sig = (label: string, x: number) => {
    page.drawLine({ start: { x, y: 112 }, end: { x: x + 200, y: 112 }, thickness: 0.8, color: muted });
    page.drawText(label, { x, y: 96, size: 10, font: regular, color: muted });
  };
  sig(safe(`For ${input.firmName}`).slice(0, 48), 90);
  sig("AINA Academy", W - 290);

  center(`Certificate no. ${input.code}`, 58, 9, regular, muted);
  center("Confirms completion of training only. It is not a regulatory qualification or certification.", 44, 8, regular, muted);

  return pdf.save();
}
