import { handleApiError } from "@/lib/api/error-handler";
/**
 * WCA CRM → Aina (2026-12-30). Only for a firm with the "wcaImport" flag.
 *
 *   GET  — { enabled }.
 *   POST multipart: file (the JSON from WCA's export-aina.js), dryRun ("1" =
 *        preview, nothing saved), createClients ("1" = clients with insurance
 *        who are not in Aina are added). See lib/imports/wca/run.ts.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { assertActiveLicense } from "@/lib/auth/license";
import { require as requireCap } from "@/lib/auth/rbac";
import { mayImportWca } from "@/lib/imports/wca/access";
import { importWca } from "@/lib/imports/wca/run";
import type { WcaExport } from "@/lib/imports/wca/map";

export const dynamic = "force-dynamic";

const MAX_BYTES = 40 * 1024 * 1024;

export async function GET() {
  try {
    return NextResponse.json({ enabled: await mayImportWca(await requireSession()) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!(await mayImportWca(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    requireCap(session.roles, "insurance.write", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") return NextResponse.json({ error: "Choose the WCA CRM file (.json)." }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "The file is over 40 MB." }, { status: 400 });
    let data: WcaExport | null = null;
    try {
      data = JSON.parse(await file.text());
    } catch { /* said below */ }
    if (data?.source !== "wca-crm" || ![data.clients, data.policies, data.claims].every(Array.isArray)) {
      return NextResponse.json({ error: "That is not a WCA CRM file (.json)." }, { status: 400 });
    }
    return NextResponse.json(await importWca(
      { tenantId: session.tenantId, userId: session.userId, branchId: session.branchId ?? null, roles: session.roles },
      data,
      { dryRun: form.get("dryRun") === "1", createClients: form.get("createClients") === "1" },
    ));
  } catch (err) {
    return handleApiError(err);
  }
}
