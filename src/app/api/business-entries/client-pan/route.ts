/**
 * GET /api/business-entries/client-pan?investorId= — the picked client's PAN,
 * for the Business Entry form's "PAN Card" box (firm flag businessEntryPan).
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { entryPanShown, loadEntryClientPan } from "@/lib/business/entry-pan-server";

export const dynamic = "force-dynamic";

const MANAGE_ROLES = ["owner", "branch_head", "rm", "back_office", "ops"];

export async function GET(req: NextRequest) {
  try {
    const session = await requireSession();
    if (!session.roles.some((r) => MANAGE_ROLES.includes(r))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    if (!(await entryPanShown(session))) return NextResponse.json({ error: "not found" }, { status: 404 });
    const investorId = z.string().uuid().safeParse(new URL(req.url).searchParams.get("investorId"));
    if (!investorId.success) return NextResponse.json({ error: "investorId is required" }, { status: 400 });
    const pan = await withTenant(session.tenantId, (tx) => loadEntryClientPan(tx, session, investorId.data));
    return NextResponse.json({ pan }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return handleApiError(err);
  }
}
