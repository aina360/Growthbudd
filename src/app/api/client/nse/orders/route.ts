/**
 * POST /api/client/nse/orders — the client places an order themself (invest
 * once, start a SIP, withdraw) for the member they are acting for. Only when
 * the firm allows it; execution-only (the client's declaration, no EUIN); a
 * fund riskier than their profile needs their explicit "I understand". NSE
 * then has the client approve (and pay) on NSE's own page: the answer carries
 * that link. The RM is notified.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { enforce } from "@/lib/rate-limit";
import { clientForNse } from "@/lib/client-portal/nse-guard";
import { placeClientOrder } from "@/lib/client-portal/nse";
import { suitabilityWarning } from "@/lib/client-portal/nse-core";
import { firstOf } from "@/lib/client-portal/rows";

export const dynamic = "force-dynamic";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.coerce.number().positive().max(1e9);
const consent = { declaration: z.literal(true), riskAck: z.boolean().optional() };

const Body = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("purchase"),
    schemeCode: z.string().trim().min(1).max(40),
    amount: money,
    payMode: z.enum(["NETBANKING", "UPI", "MANDATE"]),
    vpa: z.string().trim().max(60).nullable().optional(),
    mandateId: z.string().trim().max(20).nullable().optional(),
    ...consent,
  }),
  z.object({
    kind: z.literal("xsip"),
    schemeCode: z.string().trim().min(1).max(40),
    amount: money,
    startDate: iso,
    years: z.coerce.number().int().min(1).max(30),
    mandateId: z.string().trim().min(1).max(20),
    ...consent,
  }),
  z.object({
    kind: z.literal("redemption"),
    holdingKey: z.string().min(1).max(200),
    amount: money.nullable().optional(),
    allUnits: z.boolean().default(false),
    ...consent,
  }),
]);

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.nse.order", { limit: 10, windowSec: 3600 });
  if (limited) return limited;
  const g = await clientForNse();
  if ("res" in g) return g.res;
  const { s } = g;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    const declared = parsed.error.issues.some((i) => i.path[0] === "declaration");
    return NextResponse.json({ error: declared ? "Please confirm the declaration first." : "Please check the order and try again." }, { status: 400 });
  }
  const b = parsed.data;
  const investorId = s.viewing.id;

  // A fund riskier than the client's profile goes only with their "I understand".
  if (b.kind !== "redemption") {
    const r = await withTenant(s.tenantId, async (tx) =>
      firstOf<{ risk_profile: string | null; provisional: boolean; category: string | null }>(
        await tx.execute(sql`
          SELECT i.risk_profile, i.risk_profile_provisional AS provisional,
                 (SELECT m.scheme_category FROM nse_schemes n JOIN mf_schemes m ON m.isin = n.isin
                   WHERE n.tenant_id = ${s.tenantId}::uuid AND n.scheme_code = ${b.schemeCode} LIMIT 1) AS category
            FROM investors i WHERE i.id = ${investorId}::uuid`)
      )
    );
    const warning = suitabilityWarning(r?.risk_profile ?? null, !!r?.provisional, r?.category ?? null);
    if (warning && !b.riskAck) return NextResponse.json({ error: warning, needsRiskAck: true }, { status: 409 });
  }

  const { declaration: _d, riskAck, ...order } = b;
  void _d;
  const out = await placeClientOrder(s.tenantId, s.investorId, investorId, order);
  await withTenant(s.tenantId, (tx) =>
    recordAudit(tx, {
      tenantId: s.tenantId,
      actorType: "system",
      action: out.ok ? "client_login.nse_order" : "client_login.nse_order_failed",
      entityType: "investor",
      entityId: investorId,
      after: {
        kind: b.kind,
        signedIn: s.investorId,
        orderId: out.ok ? out.order.id : null,
        executionOnly: true,
        riskAcknowledged: !!riskAck,
        error: out.ok ? null : out.error,
      },
    })
  );
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true, orderId: out.order.id, status: out.order.status, link: out.link, error: out.order.error ?? null }, { status: 201 });
}
