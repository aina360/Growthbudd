/** A policy's uploaded files: listed in insurance_policies.documents, stored under a key made from the policy and the file id. Server only. */

import { contentTypeMatches, sniffMime } from "@/lib/storage/file-sniff";

export const POLICY_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const policyFileKey = (tenantId: string, policyId: string, fileId: string) => `tenants/${tenantId}/insurance-policies/${policyId}/${fileId}`;

const TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
export const policyFileType = (name: string): string | null => TYPES[name.toLowerCase().split(".").pop() ?? ""] ?? null;

/** Why this file is not accepted, or null: the name says what it is, and its first bytes must agree. */
export function whyNotFile(name: string, bytes: Buffer): string | null {
  const type = policyFileType(name);
  if (!type) return "Upload a PDF, a picture, or a Word or Excel file.";
  if (!bytes.length) return "The file is empty.";
  // Every type taken here has a signature, so bytes without one are something else.
  return sniffMime(bytes) && contentTypeMatches(type, bytes) ? null : "This file is not what its name says. Save it again as a PDF or a picture.";
}
