/** GET /api/opportunities/[id]/rfq/pdf — the quotation comparison for the client. */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { pdfResponse } from "@/lib/client-portal/pdf";
import { comparisonPdf, rfqEnabled } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(), { id } = await params;
    if (!z.string().uuid().safeParse(id).success || !(await rfqEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { pdf, name } = await comparisonPdf(session, id);
    return pdfResponse(pdf, name, false);
  } catch (err) {
    return handleApiError(err);
  }
}
