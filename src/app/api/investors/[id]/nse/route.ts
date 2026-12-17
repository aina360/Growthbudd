/**
 * The client's NSE MF Invest panel.
 *
 *   GET  → { enabled, connected, ucc, canAct, mandates, orders }
 *   POST { action: "refresh" } → read NSE's reports for this client's open
 *        orders and mandates now (with SIP instalments, allotments, pay-outs), and bring in every mandate NSE holds for
 *        the client's UCC (nse.transact + edit rights on the client).
 *   POST { action: "import_mandates" } → only the latter.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseDocuments, nseMandates, nseOrders } from "@/db/schema/nse";
import { users } from "@/db/schema/users";
import { getNseState } from "@/lib/kyc/credentials";
import { loadNseClient } from "@/lib/nse/access";
import { importClientMandates, syncMandates, syncOrders } from "@/lib/nse/service";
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
        .select({
          id: nseMandates.id,
          mandateId: nseMandates.mandateId,
          mandateType: nseMandates.mandateType,
          amount: nseMandates.amount,
          accountMasked: nseMandates.accountMasked,
          bankName: nseMandates.bankName,
          ifsc: nseMandates.ifsc,
          startDate: nseMandates.startDate,
          endDate: nseMandates.endDate,
          status: nseMandates.status,
          exchangeStatus: nseMandates.exchangeStatus,
          umrn: nseMandates.umrn,
          remark: nseMandates.remark,
          createdAt: nseMandates.createdAt,
        })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, session.tenantId), eq(nseMandates.investorId, id)))
        .orderBy(desc(nseMandates.createdAt))
        .limit(50);
      const orders = await tx
        .select({
          id: nseOrders.id,
          kind: nseOrders.kind,
          schemeCode: nseOrders.schemeCode,
          schemeName: nseOrders.schemeName,
          toSchemeName: nseOrders.toSchemeName,
          paymentMode: nseOrders.paymentMode,
          paymentStatus: nseOrders.paymentStatus,
          paymentRemark: nseOrders.paymentRemark,
          paymentLink: nseOrders.paymentLink,
          linkSentAt: nseOrders.linkSentAt,
          businessEntryId: nseOrders.businessEntryId,
          buySellType: nseOrders.buySellType,
          amount: nseOrders.amount,
          units: nseOrders.units,
          allUnits: nseOrders.allUnits,
          folioNo: nseOrders.folioNo,
          frequency: nseOrders.frequency,
          startDate: nseOrders.startDate,
          installments: nseOrders.installments,
          mandateId: nseOrders.mandateId,
          exchangeRef: nseOrders.exchangeRef,
          status: nseOrders.status,
          exchangeStatus: nseOrders.exchangeStatus,
          exchangeRemark: nseOrders.exchangeRemark,
          error: nseOrders.error,
          authLink: nseOrders.authLink,
          placedAt: nseOrders.placedAt,
          createdAt: nseOrders.createdAt,
          lastSyncedAt: nseOrders.lastSyncedAt,
          basketRef: nseOrders.basketRef,
          pausedFrom: nseOrders.pausedFrom,
          sipChanges: nseOrders.sipChanges,
          nextDueDate: nseOrders.nextDueDate,
          instalmentsPaid: nseOrders.instalmentsPaid,
          amountPaid: nseOrders.amountPaid,
          lastPaidDate: nseOrders.lastPaidDate,
          allottedUnits: nseOrders.allottedUnits,
          allottedNav: nseOrders.allottedNav,
          allottedAmount: nseOrders.allottedAmount,
          allottedOn: nseOrders.allottedOn,
          allottedFolio: nseOrders.allottedFolio,
          payoutAmount: nseOrders.payoutAmount,
          payoutOn: nseOrders.payoutOn,
          payoutStatus: nseOrders.payoutStatus,
          payoutMode: nseOrders.payoutMode,
          trackedAt: nseOrders.trackedAt,
          placedByName: users.name,
          placedVia: nseOrders.placedVia,
        })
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
      return {
        ok: true as const,
        body: {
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
    if (body?.action !== "refresh" && body?.action !== "import_mandates") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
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
    return NextResponse.json({ ok: true, orders: o, mandates: m.ok ? m : null, imported: imported?.ok ? imported : null, importError: imported && !imported.ok ? imported.error : null });
  } catch (e) {
    return handleApiError(e);
  }
}
