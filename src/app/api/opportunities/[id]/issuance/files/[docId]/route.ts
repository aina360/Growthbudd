import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { issuanceEnabled, readIssuanceFile } from "@/lib/insurance/issuance/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET: a proposal, payment proof, report, policy or form document of this opportunity, for anyone who can see its client. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; docId: string }> }) {
  try {
    const session = await requireSession(), { id, docId } = await params;
    if (!UUID.test(id) || !UUID.test(docId) || !(await issuanceEnabled(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const f = await readIssuanceFile(session, id, docId);
    return new NextResponse(f.bytes as unknown as BodyInit, {
      headers: {
        "Content-Type": f.type, "Content-Length": String(f.bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${encodeURIComponent(f.name)}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
