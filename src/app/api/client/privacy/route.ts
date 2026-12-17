/**
 * POST /api/client/privacy — the client uses a DPDP right from their login
 * (access, correction, erasure, withdraw consent, nominate, grievance). It
 * lands in the firm's privacy register (lib/privacy/requests.ts) with its
 * 90-day clock and a task for the compliance officer, else the owner. The
 * client's identity is already proved by their sign-in code.
 */
import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { createPrivacyRequest } from "@/lib/privacy/requests";
import { complaintHandler } from "@/lib/complaints/web-form";
import { readClientSession } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

const Body = z.object({
  type: z.enum(["access", "correction", "erasure", "withdraw_consent", "nomination", "grievance"]),
  details: z.string().trim().max(2000).optional(),
});

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.privacy", { limit: 5, windowSec: 3600 });
  if (limited) return limited;
  const s = await readClientSession();
  if (!s) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Choose what you would like us to do." }, { status: 400 });
  const out = await withTenant(s.tenantId, async (tx) => {
    const handler = await complaintHandler(tx, s.tenantId);
    if (!handler) return null;
    const inv = (await tx.execute(sql`SELECT name, email, phone FROM investors WHERE id = ${s.investorId}::uuid`)).rows[0] as { name: string; email: string | null; phone: string | null } | undefined;
    const actor = { tenantId: s.tenantId, userId: handler.id };
    const r = await createPrivacyRequest(tx, actor, {
      subject: { type: "investor", id: s.investorId }, requesterName: inv?.name ?? s.name,
      requesterEmail: inv?.email ?? null, requesterPhone: inv?.phone ?? null,
      type: parsed.data.type, channel: "website", details: `Raised from the client login, signed in with a code sent to their registered contact.${parsed.data.details ? ` ${parsed.data.details}` : ""}`,
      receivedAt: new Date(), assigneeId: handler.id,
    });
    return r;
  });
  if (!out) return NextResponse.json({ error: "Could not record this right now. Please contact the firm." }, { status: 500 });
  return NextResponse.json({ reference: out.reference }, { status: 201 });
}
