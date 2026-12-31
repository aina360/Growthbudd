/**
 * /api/insurance/quotations (flag "insuranceRfq")
 *   GET    the open RFQs a quotation can be made from
 *   POST   a quotation typed in directly, or { from: "rfq" }: one made from an RFQ's replies
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { createDirect, offerableRfqs, offerFromRfq } from "@/lib/insurance/rfq/direct";
import { DirectCreate, directInputError, OfferSave } from "@/lib/insurance/rfq/direct-core";
import { mayRaiseRfq, scope } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    if (!(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ rfqs: await withTenant(session.tenantId, (tx) => offerableRfqs(tx, session), scope(session)) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    if (!(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    if (body?.from === "rfq") {
      const offer = OfferSave.safeParse(body);
      if (!offer.success) return NextResponse.json({ error: "Tick at least one quote." }, { status: 400 });
      return NextResponse.json(await offerFromRfq(session, offer.data));
    }
    const parsed = DirectCreate.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: directInputError(parsed.error.issues) }, { status: 400 });
    return NextResponse.json(await createDirect(session, parsed.data), { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
