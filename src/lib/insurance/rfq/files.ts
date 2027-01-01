/** The papers on a request and the insurers' own quotations. Each is a document on the client; the request links to it. */

import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { type ClientOpportunity, complianceDocuments, insuranceRfqQuotes, insuranceRfqs } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { getObjectBytes, putObject } from "@/lib/storage/s3";
import { filesOf } from "../policy-care/core";
import { policyFileKey } from "../policy-care/files";
import { FILE_KINDS, papersFor } from "./form";
import { audit, fail, FILES_MAX_BYTES, need } from "./service";

const TYPES: Record<(typeof FILE_KINDS)[number], string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
export type RfqFileTarget = { slot: string } | { quoteId: string };

export const fileName = (name: string) => name.replace(/[^\w.\- ()&]+/g, "_").slice(-150) || "file";

/** Stores the bytes before the row: a row never points at a file that is not there. */
export async function addRfqFile(tx: Tx, s: SessionUser, opp: ClientOpportunity, to: RfqFileTarget, file: { name: string; bytes: Buffer }): Promise<void> {
  const r = await need(tx, s, opp), name = fileName(file.name);
  const mime = TYPES[name.split(".").pop()!.toLowerCase() as keyof typeof TYPES];
  if (!mime) throw fail("Add a PDF, a photo, or a Word or Excel file.");
  if (!file.bytes.length || file.bytes.length > FILES_MAX_BYTES) throw fail("The file must be under 15 MB.");
  const quote = "quoteId" in to ? r.quotes.find((q) => q.id === to.quoteId) : null;
  const paper = "slot" in to ? papersFor(r.policyType).find((p) => p.slot === to.slot) : null;
  if (!quote && !paper) throw fail("Not found", 404);
  if (paper && (r.files?.length ?? 0) >= 20) throw fail("20 papers at most.");
  const id = crypto.randomUUID(), key = `tenants/${s.tenantId}/rfq/${r.id}/${id.slice(0, 8)}-${name.replace(/ /g, "_")}`;
  await putObject(key, file.bytes, mime);
  await tx.insert(complianceDocuments).values({
    id, tenantId: s.tenantId, category: "other", name, description: `${r.rfqNo}, ${quote ? `quotation from ${quote.insurer}` : paper!.label}`, storageKey: key, mimeType: mime,
    sizeBytes: String(file.bytes.length), relatedEntityType: "investor", relatedEntityId: opp.investorId, tags: ["client", "rfq"], uploadedByUserId: s.userId,
  });
  if (quote) await tx.update(insuranceRfqQuotes).set({ documentId: id, documentName: name, updatedAt: new Date() }).where(and(eq(insuranceRfqQuotes.id, quote.id), eq(insuranceRfqQuotes.tenantId, s.tenantId)));
  else {
    // Appended in the database: several papers are uploaded one after another.
    await tx.update(insuranceRfqs).set({ files: sql`${insuranceRfqs.files} || ${JSON.stringify([{ slot: paper!.slot, documentId: id, name }])}::jsonb`, updatedAt: new Date() })
      .where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, s.tenantId)));
  }
  await audit(tx, s, opp.id, "insurance_rfq.file", { name, ...(quote ? { insurer: quote.insurer } : { paper: paper!.label }) });
}

/** The copy of the policy being renewed goes on its request by itself, as "Previous policy copy". A copy, so removing one never empties the other. */
export async function attachPolicyCopy(tx: Tx, r: { id: string; rfqNo: string; tenantId: string; investorId: string; userId: string }, policy: { id: string; documents: unknown }): Promise<void> {
  const copy = filesOf(policy.documents).filter((f) => f.kind === "policy" && f.size <= FILES_MAX_BYTES).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
  const name = copy && fileName(copy.name), mime = name && TYPES[name.split(".").pop()!.toLowerCase() as keyof typeof TYPES];
  if (!copy || !name || !mime) return;
  const id = crypto.randomUUID(), key = `tenants/${r.tenantId}/rfq/${r.id}/${id.slice(0, 8)}-${name.replace(/ /g, "_")}`;
  try {
    await putObject(key, await getObjectBytes(policyFileKey(r.tenantId, policy.id, copy.fileId)), mime);
  } catch (e) {
    // The request stands without it; the paper can still be added by hand.
    console.warn(`[rfq] policy copy not attached to ${r.rfqNo}: ${(e as Error).message}`);
    return;
  }
  await tx.insert(complianceDocuments).values({
    id, tenantId: r.tenantId, category: "other", name, description: `${r.rfqNo}, Previous policy copy`, storageKey: key, mimeType: mime,
    sizeBytes: String(copy.size), relatedEntityType: "investor", relatedEntityId: r.investorId, tags: ["client", "rfq"], uploadedByUserId: r.userId,
  });
  await tx.update(insuranceRfqs).set({ files: sql`${insuranceRfqs.files} || ${JSON.stringify([{ slot: "prev", documentId: id, name }])}::jsonb` })
    .where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, r.tenantId)));
}

/** Takes it off the request. The document stays with the client. */
export async function unlinkRfqFile(tx: Tx, s: SessionUser, opp: ClientOpportunity, documentId: string): Promise<void> {
  const r = await need(tx, s, opp);
  await tx.update(insuranceRfqs).set({ files: (r.files ?? []).filter((x) => x.documentId !== documentId), updatedAt: new Date() }).where(and(eq(insuranceRfqs.id, r.id), eq(insuranceRfqs.tenantId, s.tenantId)));
  await tx.update(insuranceRfqQuotes).set({ documentId: null, documentName: null, updatedAt: new Date() })
    .where(and(eq(insuranceRfqQuotes.tenantId, s.tenantId), eq(insuranceRfqQuotes.rfqId, r.id), eq(insuranceRfqQuotes.documentId, documentId)));
}

/** A file on this request, for whoever may open the request. */
export async function rfqFile(tx: Tx, s: SessionUser, opp: ClientOpportunity, documentId: string): Promise<{ key: string; name: string; mime: string }> {
  const r = await need(tx, s, opp);
  const linked = r.files?.some((x) => x.documentId === documentId) || r.quotes.some((q) => q.document?.id === documentId);
  const [d] = linked ? await tx.select({ key: complianceDocuments.storageKey, name: complianceDocuments.name, mime: complianceDocuments.mimeType }).from(complianceDocuments)
    .where(and(eq(complianceDocuments.tenantId, s.tenantId), inArray(complianceDocuments.id, [documentId]))).limit(1) : [];
  if (!d) throw fail("Not found", 404);
  return { key: d.key, name: d.name, mime: d.mime ?? "application/octet-stream" };
}
