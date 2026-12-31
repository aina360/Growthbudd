import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { openSettings } from "@/lib/insurance/claim-process/api";
import { cellText, CLAIM_IMPORT_FIELDS, CLAIM_IMPORT_ROWS, guessClaimColumns } from "@/lib/insurance/claim-process/import-core";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const refuse = (error: string) => NextResponse.json({ error }, { status: 400 });

/** POST /api/insurance-claims/import/parse — reads the sheet and guesses its columns. Saves nothing. */
export async function POST(req: NextRequest) {
  try {
    const { session } = await openSettings(true);
    requireCap(session.roles, "insurance.claims.write", session.permissions);
    const file = (await req.formData().catch(() => null))?.get("file");
    if (!file || typeof file === "string") return refuse("Choose a file.");
    if (file.size > 10 * 1024 * 1024) return refuse("The file is larger than 10 MB.");
    // raw: a CSV's 03/04/2026 stays as written, so it is read day first.
    let sheet: XLSX.WorkSheet | undefined;
    try {
      const wb = XLSX.read(Buffer.from(await file.arrayBuffer()), { type: "buffer", cellDates: true, raw: true });
      sheet = wb.Sheets[wb.SheetNames[0]];
    } catch { /* not a sheet: said below */ }
    if (!sheet) return refuse("This file could not be read. Save it as .xlsx or .csv.");
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true })
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cellText(v)]))).filter((r) => Object.values(r).some(Boolean));
    if (!rows.length) return refuse("The first sheet has no rows.");
    if (rows.length > CLAIM_IMPORT_ROWS) return refuse(`Up to ${CLAIM_IMPORT_ROWS} claims at a time; this file has ${rows.length}.`);
    const headers = Object.keys(rows[0]);
    return NextResponse.json({ headers, ourFields: CLAIM_IMPORT_FIELDS, suggestedMapping: guessClaimColumns(headers), rows, total: rows.length });
  } catch (err) {
    return handleApiError(err);
  }
}
