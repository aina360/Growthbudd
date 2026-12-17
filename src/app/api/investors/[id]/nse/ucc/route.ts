/**
 * The client's NSE UCC (Unique Client Code), which every NSE order and mandate
 * is placed under.
 *
 *   GET                         → the UCC's record on NSE: name, holding, banks (masked)
 *   POST { action: "find" }     → every UCC NSE holds for the client's PAN
 *   POST { action: "link", clientCode } → checked on NSE (same PAN), then saved
 *   POST { action: "unlink" }
 *
 * nse.transact + edit rights on the client. Linking is audited.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { investors } from "@/db/schema/investors";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { loadNseClient } from "@/lib/nse/access";
import { findUccsByPan, importClientMandates, uccDetails } from "@/lib/nse/service";

export const dynamic = "force-dynamic";

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    if (!a.client.nseUccCode) return NextResponse.json({ error: "No NSE UCC linked yet." }, { status: 400 });
    const r = await uccDetails(session.tenantId, a.client.nseUccCode);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json({ match: r.match });
  } catch (e) {
    return handleApiError(e);
  }
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("find") }),
  z.object({ action: z.literal("link"), clientCode: z.string().trim().min(1).max(20) }),
  z.object({ action: z.literal("unlink") }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    const pan = String(a.client.pan ?? "").trim().toUpperCase();
    const meta = clientMetaFromHeaders(req.headers);
    const b = parsed.data;

    if (b.action === "find") {
      if (!PAN.test(pan)) return NextResponse.json({ error: "This client has no valid PAN on record." }, { status: 400 });
      const r = await findUccsByPan(session.tenantId, pan);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      return NextResponse.json({ matches: r.matches });
    }

    let clientCode: string | null = null;
    if (b.action === "link") {
      const r = await uccDetails(session.tenantId, b.clientCode);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      if (r.match.pan && PAN.test(pan) && r.match.pan !== pan) {
        return NextResponse.json({ error: `UCC ${b.clientCode} belongs to PAN ${r.match.pan}, not this client's.` }, { status: 400 });
      }
      clientCode = r.match.clientCode;
    }

    await withTenant(session.tenantId, async (tx) => {
      await tx
        .update(investors)
        .set({ nseUccCode: clientCode, updatedAt: new Date() })
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)));
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: clientCode ? "investor.nse_ucc_linked" : "investor.nse_ucc_unlinked",
        entityType: "investor",
        entityId: id,
        before: { nseUccCode: a.client.nseUccCode ?? null },
        after: { nseUccCode: clientCode },
        ...meta,
      });
    });
    // The mandates the client already has under that code come onto the card at once.
    const mandates = clientCode ? await importClientMandates(session.tenantId, session.userId, id) : null;
    return NextResponse.json({ ok: true, ucc: clientCode, mandatesFound: mandates?.ok ? mandates.found : null });
  } catch (e) {
    return handleApiError(e);
  }
}
