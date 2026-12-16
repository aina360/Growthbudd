/**
 * POST /api/nse/orders/[id] — act on one NSE order or XSIP.
 *   { action: "link" }   → the client's authorisation / payment link, fetched again
 *   { action: "resend" } → NSE emails / texts the client the authorisation again
 *   { action: "cancel", reasonCode?, reasonText? } → ORDER_CAN / XSIP_CAN
 * nse.transact + edit rights on the order's client.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseOrders } from "@/db/schema/nse";
import { loadNseClient } from "@/lib/nse/access";
import { cancelOrder, orderLink, resendOrderAuthorisation } from "@/lib/nse/service";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["link", "resend", "cancel"]),
  reasonCode: z.string().regex(/^\d{2}$/).optional(),
  reasonText: z.string().trim().max(90).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const gate = await withTenant(session.tenantId, async (tx) => {
      const [o] = await tx
        .select({ investorId: nseOrders.investorId })
        .from(nseOrders)
        .where(and(eq(nseOrders.id, id), eq(nseOrders.tenantId, session.tenantId)))
        .limit(1);
      if (!o?.investorId) return { ok: false as const, status: 404, error: "Order not found" };
      return loadNseClient(tx, session, o.investorId, "act");
    });
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });

    const b = parsed.data;
    const r =
      b.action === "link"
        ? await orderLink(session.tenantId, id)
        : b.action === "resend"
          ? await resendOrderAuthorisation(session.tenantId, id)
          : await cancelOrder(session.tenantId, session.userId, id, { code: b.reasonCode, text: b.reasonText });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json(r);
  } catch (e) {
    return handleApiError(e);
  }
}
