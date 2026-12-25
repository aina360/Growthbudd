/**
 * A proposal that IS a PDF the firm made elsewhere (Shah Financial Services,
 * 2026-12-23): uploaded in the Proposals module, attached to a client, and
 * emailed as it is instead of the PDF the builder renders.
 *
 * Pure — the upload dialog and the server share these rules.
 */

/** Firm switch (config/feature-flags.ts). Off for everyone unless granted. */
export const PROPOSAL_PDF_UPLOAD_FLAG = "proposalPdfUpload";

/** Under the 10 MB the middleware accepts, with room for the rest of the form. */
export const MAX_PROPOSAL_PDF_BYTES = 8 * 1024 * 1024;

/** What `proposals.uploaded_pdf` holds. Written by the server only. */
export type UploadedPdf = { key: string; name: string; size: number };

export function uploadedPdfOf(p: { uploadedPdf?: unknown } | null | undefined): UploadedPdf | null {
  const v = p?.uploadedPdf as Partial<UploadedPdf> | null | undefined;
  return v && typeof v.key === "string" && v.key
    ? { key: v.key, name: String(v.name || "Proposal.pdf"), size: Number(v.size) || 0 }
    : null;
}

/** Why this file cannot be a proposal PDF, or null when it can. The bytes decide, not the name. */
export function pdfProblem(bytes: Uint8Array): string | null {
  if (!bytes.length) return "That file is empty.";
  if (bytes.length > MAX_PROPOSAL_PDF_BYTES) return `That file is too large — the limit is ${MAX_PROPOSAL_PDF_BYTES / 1024 / 1024} MB.`;
  // "%PDF"
  if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) return "Only a PDF file can be uploaded.";
  return null;
}

/** The name the client sees on the attachment: the file's own, made safe, ending in .pdf. */
export function attachmentName(name: string): string {
  const base = name
    .replace(/\.pdf$/i, "")
    .replace(/[^A-Za-z0-9 ._()-]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${base || "Proposal"}.pdf`;
}
