/**
 * POST /api/client/auth/choose — a family that shares one mobile or email:
 * after the code was verified, the person signing in picks themself.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { recordAudit } from "@/lib/audit";
import { CLIENT_COOKIE, readContact } from "@/lib/client-portal/core";
import { consumeCode, recentlyVerified } from "@/lib/client-portal/codes";
import { findClientsByContact } from "@/lib/client-portal/family";
import { loadClientFirm } from "@/lib/client-portal/firm";
import { cookieOptions, requestMeta, startClientSession } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

const Body = z.object({ firmId: z.string().uuid(), contact: z.string().trim().min(5).max(254), investorId: z.string().uuid() });

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.login.choose", { limit: 20, windowSec: 600 });
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  const contact = parsed.success ? readContact(parsed.data.contact) : null;
  if (!parsed.success || !contact) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { firmId, investorId } = parsed.data;
  const meta = await requestMeta();

  const out = await withTenant(firmId, async (tx) => {
    const firm = await loadClientFirm(tx, firmId);
    if (!firm?.enabled) return null;
    if (!(await recentlyVerified(tx, firmId, contact.channel, contact.destination))) return null;
    const matches = await findClientsByContact(tx, firmId, contact.channel, contact.destination);
    if (!matches.some((m) => m.id === investorId)) return null;
    await consumeCode(tx, firmId, contact.channel, contact.destination);
    const cookie = await startClientSession(tx, { tenantId: firmId, investorId, via: contact.channel, ...meta });
    await recordAudit(tx, {
      tenantId: firmId, actorType: "system", action: "client_login.sign_in", entityType: "investor", entityId: investorId,
      meta: { via: contact.channel, sharedContact: true }, ipAddress: meta.ip ?? undefined, userAgent: meta.userAgent ?? undefined,
    });
    return cookie;
  });
  if (!out) return NextResponse.json({ error: "Please sign in again." }, { status: 400 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(CLIENT_COOKIE, out, cookieOptions);
  return res;
}
