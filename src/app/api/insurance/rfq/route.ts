/** POST /api/insurance/rfq — a new request for quotation: the client (or a new person), the opportunity and the request together. */

import { NextRequest, NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { createRfq } from "@/lib/insurance/rfq/create";
import { RfqCreate, rfqInputError } from "@/lib/insurance/rfq/input";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    if (!(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = RfqCreate.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: rfqInputError(parsed.error.issues) }, { status: 400 });
    return NextResponse.json(await createRfq(session, parsed.data), { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
