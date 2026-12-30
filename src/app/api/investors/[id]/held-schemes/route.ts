/**
 * GET /api/investors/[id]/held-schemes — the client's own schemes for the New
 * task form's request table: what they hold, their running SIPs and their open
 * SIP rejections, each with its folio. Same access as opening the client.
 *
 *   200 { holding: HeldScheme[], sip: HeldScheme[], rejected_sip: HeldScheme[] }
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireAmounts } from "@/lib/investors/amounts";
import { handleApiError } from "@/lib/api/error-handler";
import { loadViewableInvestor } from "@/lib/investors/access";
import { loadHeldSchemes } from "@/lib/tasks/held-schemes-server";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    requireAmounts(session);
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
    const out = await withTenant(
      session.tenantId,
      async (tx) => ((await loadViewableInvestor(tx, session, id)) ? loadHeldSchemes(tx, session.tenantId, id) : null),
      { userId: session.userId, branchId: session.branchId, roles: session.roles },
    );
    if (!out) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json(out);
  } catch (err) {
    return handleApiError(err);
  }
}
