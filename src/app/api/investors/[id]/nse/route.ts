/**
 * The client's NSE MF Invest panel.
 *
 *   GET  → { enabled, connected, ucc, canAct, readiness, holdings, mandates, orders, documents }
 *   POST { action: "refresh" } → read NSE's reports for this client's open
 *        orders and mandates now (with SIP instalments, allotments, pay-outs), and bring in every mandate NSE holds for
 *        the client's UCC (nse.transact + edit rights on the client).
 *   POST { action: "import_mandates" } → only the latter.
 *   POST { action: "check_client" } → what NSE says about the client's UCC (authorised, KYC, FATCA, bank).
 *   POST { action: "resend_ucc" } → NSE mails / texts the client to authorise the UCC again.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseClientStatus, nseDocuments, nseMandates, nseOrders } from "@/db/schema/nse";
import { users } from "@/db/schema/users";
import { getNseState } from "@/lib/kyc/credentials";
import { loadNseClient } from "@/lib/nse/access";
import { importClientMandates, resendAuthorisation, syncMandates, syncOrders } from "@/lib/nse/service";
import { MANDATE_COLUMNS, ORDER_COLUMNS } from "@/lib/nse/order-columns";
import { loadNseHoldings } from "@/lib/nse/holdings";
import { refreshClientStatuses } from "@/lib/nse/readiness";
import { trackOrders } from "@/lib/nse/tracking";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    const out = await withTenant(session.tenantId, async (tx) => {
      const a = await loadNseClient(tx, session, id, "see");
      if (!a.ok) return a;
      const state = await getNseState(tx, session.tenantId);
      const mandates = await tx
        .select(MANDATE_COLUMNS)
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, session.tenantId), eq(nseMandates.investorId, id)))
        .orderBy(desc(nseMandates.createdAt))
        .limit(50);
      const orders = await tx
        .select(ORDER_COLUMNS)
        .from(nseOrders)
        .leftJoin(users, eq(users.id, nseOrders.placedBy))
        .where(and(eq(nseOrders.tenantId, session.tenantId), eq(nseOrders.investorId, id)))
        .orderBy(desc(nseOrders.createdAt))
        .limit(100);
      const documents = await tx
        .select({
          id: nseDocuments.id,
          kind: nseDocuments.kind,
          reference: nseDocuments.reference,
          fileName: nseDocuments.fileName,
          status: nseDocuments.status,
          remark: nseDocuments.remark,
          createdAt: nseDocuments.createdAt,
        })
        .from(nseDocuments)
        .where(and(eq(nseDocuments.tenantId, session.tenantId), eq(nseDocuments.investorId, id)))
        .orderBy(desc(nseDocuments.createdAt))
        .limit(30);
      const ucc = a.client.nseUccCode ?? null;
      const [status] = ucc
        ? await tx
            .select({ facts: nseClientStatus.facts, checkedAt: nseClientStatus.checkedAt })
            .from(nseClientStatus)
            .where(and(eq(nseClientStatus.tenantId, session.tenantId), eq(nseClientStatus.clientCode, ucc)))
            .limit(1)
        : [];
      const holdings = ucc && a.canAct ? await loadNseHoldings(tx, session.tenantId, id) : [];
      return {
        ok: true as const,
        body: {
          readiness: status ?? null,
          physical: state.dematPhysical === "P",
          holdings,
          connected: state.connected,
          enabled: state.connected && state.transactions,
          env: state.env,
          ucc: a.client.nseUccCode ?? null,
          pan: a.client.pan ?? null,
          canAct: a.canAct,
          mandates,
          orders,
          documents,
        },
      };
    });
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out.body);
  } catch (e) {
    return handleApiError(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const body = await req.json().catch(() => ({}));
    if (!["refresh", "import_mandates", "check_client", "resend_ucc"].includes(body?.action)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    const ucc = a.client.nseUccCode;
    if (body.action === "check_client" || body.action === "resend_ucc") {
      if (!ucc) return NextResponse.json({ error: "The client has no NSE UCC." }, { status: 400 });
      if (body.action === "resend_ucc") {
        const r = await resendAuthorisation(session.tenantId, "ucc", ucc);
        return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      }
      const r = await refreshClientStatuses(session.tenantId, [ucc]);
      return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    }
    const imported = a.client.nseUccCode ? await importClientMandates(session.tenantId, session.userId, id) : null;
    if (body.action === "import_mandates") {
      if (!imported) return NextResponse.json({ error: "The client has no NSE UCC." }, { status: 400 });
      if (!imported.ok) return NextResponse.json({ error: imported.error }, { status: imported.status ?? 502 });
      return NextResponse.json({ ok: true, imported });
    }
    const [o, m] = [await syncOrders(session.tenantId, id), await syncMandates(session.tenantId, id)];
    if (!o.ok) return NextResponse.json({ error: o.error }, { status: o.status ?? 502 });
    // Instalments, allotments and pay-outs, read now rather than on the next sync.
    await trackOrders(session.tenantId, { onlyInvestor: id, force: true }).catch(() => null);
    if (ucc) await refreshClientStatuses(session.tenantId, [ucc]).catch(() => null);
    return NextResponse.json({ ok: true, orders: o, mandates: m.ok ? m : null, imported: imported?.ok ? imported : null, importError: imported && !imported.ok ? imported.error : null });
  } catch (e) {
    return handleApiError(e);
  }
}
