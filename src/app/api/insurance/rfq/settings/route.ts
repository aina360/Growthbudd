/**
 * /api/insurance/rfq/settings — raise renewal RFQs by themselves this many
 * days before expiry (0 = off). Owner only; flag "insuranceRfq".
 *   GET    the setting, and how many each choice would raise today
 *   PATCH  { days }
 *   PUT    what the RFQ and quotation PDFs print (GET ?pdf=1 reads it)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { loadPdfProfile, savePdfProfile } from "@/lib/insurance/rfq/pdf/profile";
import { PdfProfileSave, profileError } from "@/lib/insurance/rfq/pdf/profile-core";
import { renewalPreview, saveRenewalDays } from "@/lib/insurance/rfq/renewal";
import { rfqEnabled } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";
const Body = z.object({ days: z.number().int().min(0).max(120) });

async function owner() {
  const session = await requireSession();
  if (!(await rfqEnabled(session))) return { no: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  if (!session.roles.includes("owner")) return { no: NextResponse.json({ error: "Only the owner can change this." }, { status: 403 }) };
  return { session };
}

export async function GET(req: NextRequest) {
  try {
    const { no, session } = await owner();
    if (no) return no;
    if (req.nextUrl.searchParams.get("pdf")) return NextResponse.json(await withTenant(session.tenantId, (tx) => loadPdfProfile(tx, session.tenantId)));
    return NextResponse.json(await withTenant(session.tenantId, (tx) => renewalPreview(tx, session.tenantId)));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { no, session } = await owner();
    if (no) return no;
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    await withTenant(session.tenantId, (tx) => saveRenewalDays(tx, session.tenantId, session.userId, parsed.data.days));
    return NextResponse.json({ days: parsed.data.days });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { no, session } = await owner();
    if (no) return no;
    const parsed = PdfProfileSave.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: profileError(parsed.error.issues) }, { status: 400 });
    await withTenant(session.tenantId, (tx) => savePdfProfile(tx, session.tenantId, session.userId, parsed.data));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
