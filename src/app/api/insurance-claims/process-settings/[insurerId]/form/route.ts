/** /api/insurance-claims/process-settings/[insurerId]/form — an insurer's blank claim form: GET opens it, POST replaces it, DELETE takes it off. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { idOr404, openSettings } from "@/lib/insurance/claim-process/api";
import { FORM_MAX_BYTES, readInsurerForm, setInsurerForm } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ insurerId: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const { session } = await openSettings();
    const f = await readInsurerForm(session, idOr404((await params).insurerId));
    return new NextResponse(new Uint8Array(f.bytes), {
      headers: { "Content-Type": f.type, "Content-Disposition": `${f.type === "application/pdf" ? "inline" : "attachment"}; filename="${f.name}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const { session } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    if (Number(req.headers.get("content-length") ?? 0) > FORM_MAX_BYTES + 64 * 1024) return NextResponse.json({ error: "The form is over 8 MB." }, { status: 400 });
    const file = (await req.formData().catch(() => null))?.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose a file." }, { status: 400 });
    await setInsurerForm(session, idOr404((await params).insurerId), { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  try {
    const { session } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    await setInsurerForm(session, idOr404((await params).insurerId), null);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
