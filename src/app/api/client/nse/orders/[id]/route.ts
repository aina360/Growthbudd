/**
 * POST /api/client/nse/orders/[id] — on one of the client's own NSE orders:
 *   { action: "link" }                                  NSE's page to approve (and pay)
 *   { action: "pay", payMode, vpa?, mandateId? }        choose how to pay a purchase
 * Only for the member the client may act for.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { enforce } from "@/lib/rate-limit";
import { clientForNse } from "@/lib/client-portal/nse-guard";
import { clientOrderLink, payClientOrder } from "@/lib/client-portal/nse";

export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link") }),
  z.object({
    action: z.literal("pay"),
    payMode: z.enum(["NETBANKING", "UPI", "MANDATE"]),
    vpa: z.string().trim().max(60).nullable().optional(),
    mandateId: z.string().trim().max(20).nullable().optional(),
  }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const limited = enforce(req, "client.nse.order_action", { limit: 30, windowSec: 600 });
  if (limited) return limited;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  const g = await clientForNse();
  if ("res" in g) return g.res;
  const { s } = g;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Please try again." }, { status: 400 });
  const b = parsed.data;
  const r =
    b.action === "link"
      ? await clientOrderLink(s.tenantId, s.viewing.id, id)
      : await payClientOrder(s.tenantId, s.viewing.id, id, { payMode: b.payMode, vpa: b.vpa, mandateId: b.mandateId });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r);
}
