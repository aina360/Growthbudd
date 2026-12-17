/**
 * POST /api/investors/[id]/nse/orders — place a purchase, redemption or
 * switch, or register an XSIP, STP or SWP, on NSE MF Invest for this client. nse.transact + edit
 * rights on the client, and the firm must have switched NSE orders on.
 * Answers with the order row (status placed / rejected / unknown) and, when
 * NSE gives one, the client's authorisation link.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { loadNseClient } from "@/lib/nse/access";
import { placeOrder } from "@/lib/nse/service";
import { PLAN_FREQUENCIES, STEP_UP_FREQUENCIES, XSIP_FREQUENCIES } from "@/lib/nse/payloads";

export const dynamic = "force-dynamic";

const money = z.coerce.number().positive().max(1e10);
const euin = z.string().trim().regex(/^(E\d{6})?$/i, "EUIN is E followed by 6 digits").nullable().optional();

const plan = {
  frequency: z.enum(PLAN_FREQUENCIES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  installments: z.coerce.number().int().min(1).max(1200),
  amount: money.nullable().optional(),
  units: z.coerce.number().positive().max(1e10).nullable().optional(),
  firstOrderToday: z.boolean().default(false),
  folioNo: z.string().trim().max(20).nullable().optional(),
  euin,
};

const Body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("purchase"),
    schemeCode: z.string().trim().min(1).max(30),
    buySellType: z.enum(["FRESH", "ADDITIONAL"]),
    amount: money,
    folioNo: z.string().trim().max(20).nullable().optional(),
    euin,
  }),
  z.object({
    kind: z.literal("redemption"),
    schemeCode: z.string().trim().min(1).max(30),
    amount: money.nullable().optional(),
    units: z.coerce.number().positive().max(1e10).nullable().optional(),
    allUnits: z.boolean().optional(),
    folioNo: z.string().trim().min(1).max(20),
    euin,
  }),
  z.object({
    kind: z.literal("xsip"),
    schemeCode: z.string().trim().min(1).max(30),
    amount: money,
    frequency: z.enum(XSIP_FREQUENCIES),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    installments: z.coerce.number().int().min(1).max(1200),
    mandateId: z.string().trim().min(1).max(20),
    firstOrderToday: z.boolean().default(false),
    folioNo: z.string().trim().max(20).nullable().optional(),
    euin,
    stepUp: z
      .object({
        amount: money,
        frequency: z.enum(STEP_UP_FREQUENCIES),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      })
      .nullable()
      .optional(),
  }),
  z.object({
    kind: z.literal("switch"),
    schemeCode: z.string().trim().min(1).max(30),
    toSchemeCode: z.string().trim().min(1).max(30),
    buySellType: z.enum(["FRESH", "ADDITIONAL"]),
    amount: money.nullable().optional(),
    units: z.coerce.number().positive().max(1e10).nullable().optional(),
    allUnits: z.boolean().optional(),
    folioNo: z.string().trim().max(20).nullable().optional(),
    euin,
  }),
  z.object({
    kind: z.literal("stp"),
    schemeCode: z.string().trim().min(1).max(30),
    toSchemeCode: z.string().trim().min(1).max(30),
    buySellType: z.enum(["FRESH", "ADDITIONAL"]),
    ...plan,
  }),
  z.object({
    kind: z.literal("swp"),
    schemeCode: z.string().trim().min(1).max(30),
    ...plan,
  }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return NextResponse.json({ error: i ? `${i.path.join(".") || "order"}: ${i.message}` : "Check the order" }, { status: 400 });
    }
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    const r = await placeOrder(session.tenantId, session.userId, id, parsed.data);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json({ order: r.order });
  } catch (e) {
    return handleApiError(e);
  }
}
