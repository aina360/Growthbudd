/**
 * A claim's uploaded papers. They sit in insurance_claims.documents beside the
 * links typed there, told apart by `fileId`; the storage key is made from the
 * claim and that id, never taken from the row or the request.
 */

export type ClaimDocument = { name: string; docType?: string; key?: string; url?: string; mime?: string; size?: number; uploadedAt?: string; fileId?: string };

export const claimFileKey = (tenantId: string, claimId: string, fileId: string) => `tenants/${tenantId}/insurance-claims/${claimId}/${fileId}`;
export const CLAIM_FILES_MAX = 100;

export const uploadsOf = (documents: unknown): Array<ClaimDocument & { fileId: string }> =>
  (Array.isArray(documents) ? (documents as ClaimDocument[]) : []).filter((d): d is ClaimDocument & { fileId: string } => typeof d?.fileId === "string" && d.fileId !== "");

/** The list as it is saved from a form: the links are the form's, the uploaded files stay as they are. */
export const mergeDocuments = (before: unknown, posted: ClaimDocument[]): ClaimDocument[] =>
  [...uploadsOf(before), ...posted.filter((d) => !d.fileId)];
