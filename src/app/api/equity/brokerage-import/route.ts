/**
 * The broker's report on the Equity desk (We Care, 2027-01-01).
 *   GET  → the reports taken in.
 *   POST → multipart file; without `save` only shows what it would do. `typed`
 *          = replace also changes trading days typed by hand.
 */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { requireAny } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { assertEquityDesk } from "@/lib/equity/access";
import { importReport, listImports, previewReport } from "@/lib/equity/brokerage-import";
import { readReport } from "@/lib/equity/iifl-report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BYTES = 10 * 1024 * 1024;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export async function GET() {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["equity.desk", "reports.business", "reports.manage"], session.permissions);
    await assertEquityDesk(session);
    return NextResponse.json({ imports: await withTenant(session.tenantId, async (tx) => listImports(tx, session.tenantId)) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, ["equity.desk", "reports.business", "reports.manage"], session.permissions);
    await assertEquityDesk(session);
    const form = await req.formData().catch(() => null), file = form?.get("file");
    if (!file || typeof file === "string" || !file.size) return NextResponse.json({ error: "Choose the report file." }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "The file is larger than 10 MB. Import it in smaller periods." }, { status: 400 });
    const rows = readReport(Buffer.from(await file.arrayBuffer()), today());
    const typed = form?.get("typed") === "replace" ? "replace" as const : "keep" as const;
    const result = await withTenant(session.tenantId, async (tx) =>
      form?.get("save") === "1"
        ? { done: await importReport(tx, session, rows, { fileName: file.name, typed }) }
        : { preview: await previewReport(tx, session.tenantId, rows) });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
