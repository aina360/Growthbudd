/** POST /api/imports/wca/rfqs/files — one paper of an imported request: multipart file, wcaId, and slot or insurer. Safe to send again. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { mayImportWca } from "@/lib/imports/wca/access";
import { importWcaRfqFile } from "@/lib/imports/wca/rfq-run";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.write", session.permissions);
    if (!(await mayImportWca(session)) || !(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const form = await req.formData().catch(() => null), file = form?.get("file"), wcaId = String(form?.get("wcaId") ?? ""), insurer = form?.get("insurer");
    if (!file || typeof file === "string" || !wcaId) return NextResponse.json({ error: "Choose a file." }, { status: 400 });
    const to = typeof insurer === "string" && insurer ? { wcaId, insurer } : { wcaId, slot: String(form?.get("slot") ?? "") };
    return NextResponse.json(await importWcaRfqFile(session, to, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }));
  } catch (err) {
    return handleApiError(err);
  }
}
