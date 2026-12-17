/**
 * GET /api/agencies/import/sample            — the sample Excel sheet
 * GET /api/agencies/import/sample?format=csv — the same columns as a CSV file
 */
import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { sampleResponse } from "@/lib/imports/sheet/http";
import { agenciesImport } from "@/lib/imports/sheet/agencies";
import { buildSampleCsv, sampleFileName } from "@/lib/imports/sheet/write";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    if (req.nextUrl.searchParams.get("format") !== "csv") return await sampleResponse(agenciesImport);
    const session = await requireSession();
    agenciesImport.authorize(session);
    return new NextResponse(new Uint8Array(buildSampleCsv(agenciesImport.spec)), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${sampleFileName(agenciesImport.spec, "csv")}"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
