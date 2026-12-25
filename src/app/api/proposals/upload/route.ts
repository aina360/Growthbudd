import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/proposals/upload  (multipart: file, investorId, title, type?,
 * totalInvestment?, validUntil?, suitabilityNote?) → { id, proposalNumber }
 *
 * A proposal made outside the CRM: the PDF is attached to a client as a draft
 * proposal, and "Send via Email" sends that file. A second copy goes on the
 * client's Documents, so it is on their record even if the proposal is deleted.
 *
 * Behind the firm switch `proposalPdfUpload`; 404 for every other firm.
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { loadViewableInvestor } from "@/lib/investors/access";
import { complianceDocuments, proposals } from "@/db/schema";
import { nextProposalNumber } from "@/lib/proposals/number";
import { proposalPdfUploadEnabled } from "@/lib/proposals/uploaded-pdf";
import { MAX_PROPOSAL_PDF_BYTES, attachmentName, pdfProblem } from "@/lib/proposals/uploaded-pdf-core";
import { deleteObject, putObject, vaultKey } from "@/lib/storage/s3";
import { firmFolderName } from "@/lib/storage/firm-folder";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Fields = z.object({
  investorId: z.string().uuid(),
  title: z.string().trim().min(2).max(200),
  type: z.enum(["comprehensive", "mutual_fund", "insurance", "pms", "aif", "mixed"]).default("mutual_fund"),
  totalInvestment: z.coerce.number().positive().max(1e12).optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  suitabilityNote: z.string().trim().max(2000).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "proposal.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    if (!(await proposalPdfUploadEnabled(session))) return NextResponse.json({ error: "not found" }, { status: 404 });

    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "expected multipart/form-data" }, { status: 400 });
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose the proposal PDF." }, { status: 400 });
    if (file.size > MAX_PROPOSAL_PDF_BYTES) {
      return NextResponse.json({ error: `That file is too large — the limit is ${MAX_PROPOSAL_PDF_BYTES / 1024 / 1024} MB.` }, { status: 413 });
    }
    // Empty boxes arrive as "" — leave them out rather than read them as 0.
    const parse = Fields.safeParse(
      Object.fromEntries([...form.entries()].filter(([k, v]) => k !== "file" && typeof v === "string" && v.trim() !== "")),
    );
    if (!parse.success) return NextResponse.json({ error: "Pick a client and give the proposal a title.", issues: parse.error.issues }, { status: 400 });
    const b = parse.data;
    const bytes = Buffer.from(await file.arrayBuffer());
    const problem = pdfProblem(bytes);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    // The client must be in the caller's book — checked before anything is stored.
    const client = await withTenant(session.tenantId, (tx) => loadViewableInvestor(tx, session, b.investorId));
    if (!client) return NextResponse.json({ error: "client not found" }, { status: 404 });

    const name = attachmentName(file.name || "Proposal.pdf");
    const firm = await firmFolderName(session.tenantId);
    const ctx = { firm, uploader: session.name, client: client.name };
    // Two objects: removing the client's document must not take the proposal's file with it.
    const key = vaultKey(session.tenantId, "general", name, { ...ctx, docType: "proposal" });
    const docKey = vaultKey(session.tenantId, "general", name, { ...ctx, docType: "proposal-document" });
    await putObject(key, bytes, "application/pdf");
    await putObject(docKey, bytes, "application/pdf");

    const id = uuid();
    const clientMeta = clientMetaFromHeaders(req.headers);
    let proposalNumber: string;
    try {
      proposalNumber = await withTenant(session.tenantId, async (tx) => {
        const number = await nextProposalNumber(tx);
        await tx.insert(proposals).values({
          id,
          tenantId: session.tenantId,
          branchId: session.branchId ?? null,
          proposalNumber: number,
          recipientType: "investor",
          investorId: client.id,
          recipientName: client.name,
          recipientEmail: (client as any).email ?? null,
          recipientPhone: (client as any).phone ?? (client as any).mobile ?? null,
          type: b.type,
          title: b.title,
          products: [],
          totalInvestment: b.totalInvestment != null ? String(b.totalInvestment) : null,
          status: "draft",
          validUntil: b.validUntil ? new Date(b.validUntil) : null,
          preparedByUserId: session.userId,
          preparedAt: new Date(),
          suitabilityNote: b.suitabilityNote ?? null,
          uploadedPdf: { key, name, size: bytes.length },
        } as any);

        await tx.insert(complianceDocuments).values({
          tenantId: session.tenantId,
          category: "other",
          name: `${number} ${name}`,
          description: `Proposal "${b.title}"`,
          storageKey: docKey,
          mimeType: "application/pdf",
          sizeBytes: String(bytes.length),
          relatedEntityType: "investor",
          relatedEntityId: client.id,
          tags: ["client", "proposal"],
          uploadedByUserId: session.userId,
        } as any);

        await recordAudit(tx, {
          tenantId: session.tenantId,
          actorUserId: session.userId,
          action: "proposal.create",
          entityType: "proposal",
          entityId: id,
          after: { proposalNumber: number, title: b.title, type: b.type, status: "draft", uploadedPdf: name },
          ...clientMeta,
        });
        return number;
      });
    } catch (e) {
      await Promise.all([deleteObject(key), deleteObject(docKey)].map((p) => p.catch(() => {})));
      throw e;
    }

    return NextResponse.json({ id, proposalNumber }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
