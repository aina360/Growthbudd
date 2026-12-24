/**
 * POST /api/nse/orders/[id] — act on one NSE order or XSIP.
 *   { action: "link" }   → the client's authorisation / payment link, fetched again
 *   { action: "resend" } → NSE emails / texts the client the authorisation again
 *   { action: "cancel", reasonCode?, reasonText? } → ORDER_CAN / XSIP_CAN / STP_CAN / SWP_CAN
 *   { action: "pay", mode, bankIndex?, vpa?, utr?, chequeNo?, chequeDate?, mandateId?, alsoOrderIds? }
 *        → NSE payment; alsoOrderIds pays the client's other purchases with it (the cart)
 *   { action: "pause" | "resume", effectiveDate, remarks? } → XSIP_PAUSE
 *   { action: "topup", amount, startDate, endDate } → SIP_TOPUP (annual)
 *   { action: "change_amount", amount } → XSIP_MOD (after three instalments)
 *   { action: "check_payment" } → where the payment stands
 *   { action: "send", channel } → the link to the client by email / WhatsApp (dispatch())
 * nse.transact + edit rights on the order's client.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseOrders } from "@/db/schema/nse";
import { loadNseClient } from "@/lib/nse/access";
import { cancelOrder, checkPayment, orderLink, payForOrder, resendOrderAuthorisation } from "@/lib/nse/service";
import { sendNseLink } from "@/lib/nse/send-link";
import { changeSipAmount, pauseSip, topUpSip } from "@/lib/nse/sip-changes";
import { PAYMENT_MODES } from "@/lib/nse/payloads";

export const dynamic = "force-dynamic";

const Body = z.object({
  action: z.enum(["link", "resend", "cancel", "pay", "check_payment", "send", "pause", "resume", "topup", "change_amount"]),
  alsoOrderIds: z.array(z.string().uuid()).max(49).optional(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  remarks: z.string().trim().max(200).nullable().optional(),
  amount: z.coerce.number().positive().max(1e9).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reasonCode: z.string().regex(/^\d{2}$/).optional(),
  reasonText: z.string().trim().max(90).optional(),
  mode: z.enum(PAYMENT_MODES).optional(),
  bankIndex: z.coerce.number().int().min(1).max(5).nullable().optional(),
  vpa: z.string().trim().max(256).nullable().optional(),
  utr: z.string().trim().max(30).nullable().optional(),
  chequeNo: z.string().trim().max(10).nullable().optional(),
  chequeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  mandateId: z.string().trim().max(20).nullable().optional(),
  channel: z.enum(["email", "whatsapp"]).optional(),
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
    if (b.action === "pay" && !b.mode) return NextResponse.json({ error: "Pick how the client pays." }, { status: 400 });
    if (b.action === "send" && !b.channel) return NextResponse.json({ error: "Pick email or WhatsApp." }, { status: 400 });
    if ((b.action === "pause" || b.action === "resume") && !b.effectiveDate) return NextResponse.json({ error: "Pick the date it takes effect." }, { status: 400 });
    if (b.action === "topup" && (!b.amount || !b.startDate || !b.endDate)) return NextResponse.json({ error: "Enter the top-up amount and its start and end." }, { status: 400 });
    if (b.action === "pay" && b.alsoOrderIds?.length) {
      // Every order in the cart must be this client's.
      const same = await withTenant(session.tenantId, (tx) =>
        tx
          .select({ id: nseOrders.id, investorId: nseOrders.investorId })
          .from(nseOrders)
          .where(and(eq(nseOrders.tenantId, session.tenantId), inArray(nseOrders.id, b.alsoOrderIds!)))
      );
      if (same.length !== b.alsoOrderIds.length || same.some((x) => x.investorId !== gate.client.id))
        return NextResponse.json({ error: "Orders paid together must be for the same client." }, { status: 400 });
    }
    if (b.action === "pause" || b.action === "resume") {
      const r = await pauseSip(session.tenantId, session.userId, id, { pause: b.action === "pause", effectiveDate: b.effectiveDate!, remarks: b.remarks });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      return NextResponse.json(r);
    }
    if (b.action === "change_amount") {
      if (!b.amount) return NextResponse.json({ error: "Enter the new amount." }, { status: 400 });
      const r = await changeSipAmount(session.tenantId, session.userId, id, b.amount);
      return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    }
    if (b.action === "topup") {
      const r = await topUpSip(session.tenantId, session.userId, id, { amount: b.amount!, startDate: b.startDate!, endDate: b.endDate! });
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      return NextResponse.json(r);
    }
    const r =
      b.action === "link"
        ? await orderLink(session.tenantId, id)
        : b.action === "resend"
          ? await resendOrderAuthorisation(session.tenantId, id)
          : b.action === "pay"
            ? await payForOrder(session.tenantId, session.userId, id, { ...b, mode: b.mode! })
            : b.action === "check_payment"
              ? await checkPayment(session.tenantId, id)
              : b.action === "send"
                ? await sendNseLink(session.tenantId, session.userId, { kind: "order", id }, b.channel!)
                : await cancelOrder(session.tenantId, session.userId, id, { code: b.reasonCode, text: b.reasonText });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json(r);
  } catch (e) {
    return handleApiError(e);
  }
}
