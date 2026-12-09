import { v4 as uuid } from "uuid";
import { and, eq } from "drizzle-orm";
import { complianceDocuments } from "@/db/schema";
import type { Nominee } from "./nominee";

/**
 * Register each nominee's uploaded PAN document as a CLIENT document
 * (`compliance_documents` linked to the investor) so it surfaces in the client's
 * Documents tab alongside their other files.
 *
 * Idempotent: skips any PAN file already registered for this investor (matched
 * by storage key), so repeated PATCHes never create duplicates. Must run inside
 * a `withTenant` transaction.
 */
export async function registerNomineePanDocs(
  tx: any,
  tenantId: string,
  investorId: string,
  nominees: Nominee[] | undefined,
  uploadedByUserId: string,
  /** A firm whose nominee form asks for an Identity Number and one document, not a PAN. */
  identityNumber = false
): Promise<void> {
  const withDocs = (nominees ?? []).filter((n) => n.panDocKey || n.aadhaarDocKey);
  if (!withDocs.length) return;

  const existing = await tx
    .select({ key: complianceDocuments.storageKey })
    .from(complianceDocuments)
    .where(
      and(
        eq(complianceDocuments.tenantId, tenantId),
        eq(complianceDocuments.relatedEntityType, "investor"),
        eq(complianceDocuments.relatedEntityId, investorId)
      )
    );
  const have = new Set<string>(existing.map((r: any) => r.key).filter(Boolean));

  for (const n of withDocs) {
    const who = n.name?.trim() || "nominee";
    const files = [
      {
        key: n.panDocKey,
        kind: identityNumber ? "document" : "PAN",
        detail: identityNumber
          ? n.pan ? `Nominee ${n.idType ? `${n.idType} number` : "identity number"}: ${n.pan}` : "Nominee document"
          : n.pan ? `Nominee PAN: ${n.pan}` : "Nominee PAN document",
        mime: n.panDocMime,
        size: n.panDocSize,
      },
      {
        key: n.aadhaarDocKey,
        kind: "Aadhaar",
        detail: n.aadhaarLast4 ? `Nominee Aadhaar: XXXX XXXX ${n.aadhaarLast4}` : "Nominee Aadhaar document",
        mime: n.aadhaarDocMime,
        size: n.aadhaarDocSize,
      },
    ];
    for (const f of files) {
      if (!f.key || have.has(f.key)) continue;
      await tx.insert(complianceDocuments).values({
        id: uuid(),
        tenantId,
        category: "other",
        name: `Nominee ${f.kind} — ${who}`,
        description: f.detail,
        storageKey: f.key,
        mimeType: f.mime ?? null,
        sizeBytes: f.size != null ? String(f.size) : null,
        relatedEntityType: "investor",
        relatedEntityId: investorId,
        tags: ["client", "nominee"],
        uploadedByUserId,
      } as any);
      have.add(f.key);
    }
  }
}
