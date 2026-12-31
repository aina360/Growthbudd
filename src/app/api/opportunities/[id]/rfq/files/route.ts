/**
 * /api/opportunities/[id]/rfq/files — the papers on a request and the insurers' own quotations.
 *   GET    ?documentId=   opens one
 *   POST   multipart: file, and slot (a paper) or quoteId (that insurer's quotation)
 *   DELETE ?documentId=   takes it off the request; the client keeps the document
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { addRfqFile, rfqFile, unlinkRfqFile } from "@/lib/insurance/rfq/files";
import { FILES_MAX_BYTES, loadRfq, mayRaiseRfq, quotableOpportunity, rfqEnabled, scope } from "@/lib/insurance/rfq/service";
import { getObjectBytes } from "@/lib/storage/s3";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };
const uuid = z.string().uuid();
const NOT_FOUND = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession(), { id } = await params, documentId = new URL(req.url).searchParams.get("documentId") ?? "";
    if (!uuid.safeParse(id).success || !uuid.safeParse(documentId).success || !(await rfqEnabled(session))) return NOT_FOUND();
    const f = await withTenant(session.tenantId, async (tx) => rfqFile(tx, session, await quotableOpportunity(tx, session, id, false), documentId), scope(session));
    const inline = /^(application\/pdf|image\/)/.test(f.mime);
    return new NextResponse(new Uint8Array(await getObjectBytes(f.key)), {
      headers: { "content-type": f.mime, "content-disposition": `${inline ? "inline" : "attachment"}; filename="${f.name.replace(/[^\w.\- ()]/g, "_")}"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession(), { id } = await params;
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    if (!uuid.safeParse(id).success || !(await mayRaiseRfq(session))) return NOT_FOUND();
    const form = await req.formData().catch(() => null), file = form?.get("file"), slot = form?.get("slot"), quoteId = form?.get("quoteId");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose a file." }, { status: 400 });
    if (file.size > FILES_MAX_BYTES) return NextResponse.json({ error: "The file must be under 15 MB." }, { status: 400 });
    const to = typeof quoteId === "string" && uuid.safeParse(quoteId).success ? { quoteId } : { slot: String(slot ?? "") };
    const bytes = Buffer.from(await file.arrayBuffer());
    const rfq = await withTenant(session.tenantId, async (tx) => {
      await addRfqFile(tx, session, await quotableOpportunity(tx, session, id), to, { name: file.name, bytes });
      return loadRfq(tx, session.tenantId, id);
    }, scope(session));
    return NextResponse.json({ rfq }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  try {
    const session = await requireSession(), { id } = await params, documentId = new URL(req.url).searchParams.get("documentId") ?? "";
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    if (!uuid.safeParse(id).success || !uuid.safeParse(documentId).success || !(await mayRaiseRfq(session))) return NOT_FOUND();
    const rfq = await withTenant(session.tenantId, async (tx) => {
      await unlinkRfqFile(tx, session, await quotableOpportunity(tx, session, id), documentId);
      return loadRfq(tx, session.tenantId, id);
    }, scope(session));
    return NextResponse.json({ rfq });
  } catch (err) {
    return handleApiError(err);
  }
}
