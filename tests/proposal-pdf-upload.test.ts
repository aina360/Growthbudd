/**
 * Uploaded proposal PDFs (firm switch proposalPdfUpload, Shah Financial): what
 * counts as a PDF, the attachment's name, and that the switch is on for that
 * one firm only.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FEATURE_FLAGS } from "@/config/feature-flags";
import {
  MAX_PROPOSAL_PDF_BYTES, PROPOSAL_PDF_UPLOAD_FLAG, attachmentName, pdfProblem, uploadedPdfOf,
} from "@/lib/proposals/uploaded-pdf-core";
import { applyCurrentContact } from "@/lib/proposals/contact";

describe("uploaded proposal PDF", () => {
  it("takes a PDF by its bytes, not its name", () => {
    expect(pdfProblem(Buffer.from("%PDF-1.7\nhello"))).toBeNull();
    expect(pdfProblem(Buffer.from("MZ\u0090 not a pdf"))).toMatch(/Only a PDF/);
    expect(pdfProblem(Buffer.alloc(0))).toMatch(/empty/);
    const big = Buffer.alloc(MAX_PROPOSAL_PDF_BYTES + 1);
    big.write("%PDF");
    expect(pdfProblem(big)).toMatch(/too large/);
  });

  it("makes the attachment name safe and keeps it a .pdf", () => {
    expect(attachmentName("Retirement plan (v2).PDF")).toBe("Retirement plan (v2).pdf");
    expect(attachmentName('../a<b>"c".pdf')).toBe(".._a_b_c_.pdf");
    expect(attachmentName(".pdf")).toBe("Proposal.pdf");
  });

  it("reads only a stored file that has a key", () => {
    expect(uploadedPdfOf({ uploadedPdf: null })).toBeNull();
    expect(uploadedPdfOf({ uploadedPdf: { name: "x.pdf" } })).toBeNull();
    expect(uploadedPdfOf({ uploadedPdf: { key: "k", name: "x.pdf", size: 3 } })).toEqual({ key: "k", name: "x.pdf", size: 3 });
  });

  it("is a registered switch, turned on for Shah Financial's ARN alone", () => {
    expect(FEATURE_FLAGS.some((f) => f.key === PROPOSAL_PDF_UPLOAD_FLAG)).toBe(true);
    const sql = readFileSync("drizzle/migrations/0410_shah_proposal_pdf_upload.sql", "utf8");
    expect(sql).toContain("= '173086'");
    expect(sql).toContain(`{"${PROPOSAL_PDF_UPLOAD_FLAG}": true}`);
  });
});

describe("where a proposal is sent", () => {
  const p = { status: "draft", recipientEmail: null as string | null, recipientPhone: "9000000001" };

  it("uses the record's contact as it is now, while the proposal can still be sent", () => {
    expect(applyCurrentContact(p, { email: " new@x.in ", phone: null })).toMatchObject({ recipientEmail: "new@x.in", recipientPhone: null });
  });

  it("keeps what is stored once the client has answered, or with no record to read", () => {
    const done = { ...p, status: "accepted" };
    expect(applyCurrentContact(done, { email: "new@x.in", phone: null })).toBe(done);
    expect(applyCurrentContact(p, null)).toBe(p);
  });
});
