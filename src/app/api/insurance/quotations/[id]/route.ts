/** PUT /api/insurance/quotations/[id] — edit a direct quotation the client has not been given yet. The id is the opportunity's. */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { require as requireCap } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { updateDirect } from "@/lib/insurance/rfq/direct";
import { directInputError, DirectSave } from "@/lib/insurance/rfq/direct-core";
import { mayRaiseRfq } from "@/lib/insurance/rfq/service";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(), { id } = await params;
    requireCap(session.roles, "insurance.quotes.write", session.permissions);
    if (!z.string().uuid().safeParse(id).success || !(await mayRaiseRfq(session))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const parsed = DirectSave.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: directInputError(parsed.error.issues) }, { status: 400 });
    return NextResponse.json(await updateDirect(session, id, parsed.data));
  } catch (err) {
    return handleApiError(err);
  }
}
