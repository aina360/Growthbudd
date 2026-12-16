/**
 * POST /api/nse/mandates/[id] — the client's eNACH authorisation for a mandate.
 *   { action: "link" }   → NSE's link, fetched again
 *   { action: "resend" } → NSE emails / texts it to the client again
 *   { action: "send", channel } → the link to the client by email / WhatsApp (dispatch())
 * nse.transact + edit rights on the mandate's client.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseMandates } from "@/db/schema/nse";
import { loadNseClient } from "@/lib/nse/access";
import { mandateLink, resendAuthorisation } from "@/lib/nse/service";
import { sendNseLink } from "@/lib/nse/send-link";

export const dynamic = "force-dynamic";

const Body = z.object({ action: z.enum(["link", "resend", "send"]), channel: z.enum(["email", "whatsapp"]).optional() });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const gate = await withTenant(session.tenantId, async (tx) => {
      const [m] = await tx
        .select({ investorId: nseMandates.investorId, mandateId: nseMandates.mandateId })
        .from(nseMandates)
        .where(and(eq(nseMandates.id, id), eq(nseMandates.tenantId, session.tenantId)))
        .limit(1);
      if (!m?.investorId) return { ok: false as const, status: 404, error: "Mandate not found" };
      const a = await loadNseClient(tx, session, m.investorId, "act");
      return a.ok ? { ok: true as const, mandateId: m.mandateId } : a;
    });
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
    if (parsed.data.action === "send") {
      const r = await sendNseLink(session.tenantId, session.userId, { kind: "mandate", id }, parsed.data.channel ?? "email");
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
      return NextResponse.json(r);
    }
    if (parsed.data.action === "link") {
      const r = await mandateLink(session.tenantId, id);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
      return NextResponse.json(r);
    }
    if (!gate.mandateId) return NextResponse.json({ error: "NSE has not given this mandate a number yet." }, { status: 400 });
    const r = await resendAuthorisation(session.tenantId, "mandate", gate.mandateId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json(r);
  } catch (e) {
    return handleApiError(e);
  }
}
