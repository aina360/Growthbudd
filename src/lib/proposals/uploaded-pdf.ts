/** Server side of an uploaded proposal PDF — see uploaded-pdf-core.ts. */

import { loadTenantLicense } from "@/lib/auth/license";
import type { SessionUser } from "@/lib/auth/session";
import { getObjectBytes } from "@/lib/storage/s3";
import { PROPOSAL_PDF_UPLOAD_FLAG, uploadedPdfOf } from "./uploaded-pdf-core";

export async function proposalPdfUploadEnabled(session: SessionUser): Promise<boolean> {
  return (await loadTenantLicense(session.tenantId, session.roles)).featureFlags?.[PROPOSAL_PDF_UPLOAD_FLAG] === true;
}

/**
 * The uploaded file of a proposal that has one, else null (the caller renders
 * the built proposal). Throws when the file cannot be read: an uploaded
 * proposal has no other PDF to stand in for it.
 */
export async function uploadedPdfBytes(p: { uploadedPdf?: unknown }): Promise<Buffer | null> {
  const up = uploadedPdfOf(p);
  return up ? getObjectBytes(up.key) : null;
}
