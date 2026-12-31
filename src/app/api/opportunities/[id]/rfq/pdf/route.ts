/** GET /api/opportunities/[id]/rfq/pdf — what the client gets; ?kind=request is the request itself, ?kind=comparison or quotation picks the layout. */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { pdfResponse } from "@/lib/client-portal/pdf";
import { comparisonPdf, ownRequestPdf, rfqEnabled } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(), { id } = await params;
    if (!z.string().uuid().safeParse(id).success || !(await rfqEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const kind = new URL(req.url).searchParams.get("kind");
    const { pdf, name } = kind === "request" ? await ownRequestPdf(session, id) : await comparisonPdf(session, id, kind === "quotation" || kind === "comparison" ? kind : undefined);
    return pdfResponse(pdf, name, false);
  } catch (err) {
    return handleApiError(err);
  }
}
