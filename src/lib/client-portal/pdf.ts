/** Shared bits of the client login's PDF downloads. Server only. */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { tenants } from "@/db/schema";
import { recordAudit } from "@/lib/audit";

export async function loadPdfBrand(tx: Tx, tenantId: string) {
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  return {
    displayName: t?.displayName ?? null, legalName: t?.legalName ?? null, arn: t?.arn ?? null, euin: t?.principalEuin ?? null,
    primaryColor: t?.primaryColor ?? null, secondaryColor: t?.secondaryColor ?? null, logoUrl: t?.logoUrl ?? null,
    gstNumber: t?.gstNumber ?? null, phone: t?.phone ?? null, email: t?.email ?? null, website: t?.website ?? null,
  };
}

/** Every download is written to the audit trail: who, what, for whom. */
export async function auditDownload(tx: Tx, tenantId: string, signedInId: string, forId: string, report: string, meta: Record<string, unknown> = {}) {
  await recordAudit(tx, {
    tenantId, actorType: "system", action: "client_login.download", entityType: "investor", entityId: forId,
    meta: { report, signedIn: signedInId, ...meta },
  });
}

export function pdfResponse(pdf: Buffer, filename: string, download: boolean) {
  const safe = filename.replace(/[^A-Za-z0-9_.-]+/g, "_").slice(0, 80);
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${safe}"`,
      "cache-control": "no-store",
    },
  });
}
