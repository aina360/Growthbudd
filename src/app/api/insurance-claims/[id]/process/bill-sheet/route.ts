/** GET /api/insurance-claims/[id]/process/bill-sheet — the claim's bills as a PDF for the file. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { openClaimProcess } from "@/lib/insurance/claim-process/api";
import { billSheetPdf } from "@/lib/insurance/claim-process/service";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { session, id } = await openClaimProcess(params);
    const { pdf, name } = await billSheetPdf(session, id);
    return new NextResponse(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
