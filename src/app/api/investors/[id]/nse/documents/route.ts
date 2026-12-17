/**
 * POST /api/investors/[id]/nse/documents — send a signed form to NSE for this
 * client (multipart: kind, file, mandateId?, bankIndex?). The file goes to NSE
 * and is not kept. nse.transact + edit rights on the client.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { NSE_DOCUMENT_KINDS, type NseDocumentKind } from "@/db/schema/nse";
import { loadNseClient } from "@/lib/nse/access";
import { UPLOAD_MAX_BYTES } from "@/lib/nse/payloads";
import { uploadNseForm } from "@/lib/nse/uploads";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    if (!a.client.nseUccCode) return NextResponse.json({ error: "Link the client's NSE UCC first." }, { status: 400 });

    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Send the file as a form upload." }, { status: 400 });
    const kind = String(form.get("kind") ?? "") as NseDocumentKind;
    if (!NSE_DOCUMENT_KINDS.includes(kind)) return NextResponse.json({ error: "Pick which form this is." }, { status: 400 });
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Pick the file." }, { status: 400 });
    if (file.size > UPLOAD_MAX_BYTES) return NextResponse.json({ error: "The file is larger than 5 MB." }, { status: 400 });
    const bankIndex = Number(form.get("bankIndex") ?? "");

    const r = await uploadNseForm(
      session.tenantId,
      session.userId,
      { id, nseUccCode: a.client.nseUccCode, pan: a.client.pan ?? null },
      {
        kind,
        fileName: file.name || "form",
        bytes: Buffer.from(await file.arrayBuffer()),
        mandateId: String(form.get("mandateId") ?? "") || null,
        bankIndex: Number.isInteger(bankIndex) && bankIndex >= 1 && bankIndex <= 5 ? bankIndex : null,
      }
    );
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json(r);
  } catch (e) {
    return handleApiError(e);
  }
}
