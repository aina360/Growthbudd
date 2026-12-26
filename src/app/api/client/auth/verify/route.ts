/**
 * POST /api/client/auth/verify — check the code and sign the client in.
 * When the number or email is on several family members' records, the answer
 * lists them (first names only) and /choose finishes the sign-in.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { recordAudit } from "@/lib/audit";
import { CLIENT_COOKIE, readContact } from "@/lib/client-portal/core";
import { checkCode, consumeCode } from "@/lib/client-portal/codes";
import { findClientsByContact } from "@/lib/client-portal/family";
import { loadClientFirm } from "@/lib/client-portal/firm";
import { cookieOptions, requestMeta, startClientSession } from "@/lib/client-portal/session";

export const dynamic = "force-dynamic";

const Body = z.object({ firmId: z.string().uuid(), contact: z.string().trim().min(5).max(254), code: z.string().trim().min(4).max(8) });

// One answer for "no code" and "an old code": a number that signed in before
// must read the same as one the firm has never seen.
const NO_LIVE_CODE = "That code has expired. Ask for a new one.";
const REASON: Record<string, string> = {
  missing: NO_LIVE_CODE,
  expired: NO_LIVE_CODE,
  locked: "Too many wrong tries. Ask for a new code.",
  wrong: "That code is not right.",
};

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.login.verify", { limit: 20, windowSec: 600 });
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  const contact = parsed.success ? readContact(parsed.data.contact) : null;
  if (!parsed.success || !contact) return NextResponse.json({ error: "Enter the 6-digit code." }, { status: 400 });
  const { firmId, code } = parsed.data;
  const meta = await requestMeta();

  const out = await withTenant(firmId, async (tx) => {
    const firm = await loadClientFirm(tx, firmId);
    if (!firm?.enabled) return { kind: "off" as const };
    const check = await checkCode(tx, firmId, contact.channel, contact.destination, code);
    if (!check.ok) return { kind: "bad" as const, reason: check.reason, attemptsLeft: check.attemptsLeft };
    const matches = await findClientsByContact(tx, firmId, contact.channel, contact.destination);
    if (matches.length === 0) return { kind: "bad" as const, reason: "missing" as const };
    if (matches.length > 1) {
      return { kind: "choose" as const, people: matches.map((m) => ({ id: m.id, name: m.name.split(/\s+/)[0] ?? m.name })) };
    }
    await consumeCode(tx, firmId, contact.channel, contact.destination);
    const cookie = await startClientSession(tx, { tenantId: firmId, investorId: matches[0].id, via: contact.channel, ...meta });
    await recordAudit(tx, {
      tenantId: firmId, actorType: "system", action: "client_login.sign_in", entityType: "investor", entityId: matches[0].id,
      meta: { via: contact.channel }, ipAddress: meta.ip ?? undefined, userAgent: meta.userAgent ?? undefined,
    });
    return { kind: "in" as const, cookie };
  });

  if (out.kind === "off") return NextResponse.json({ error: "Client login is not available for this firm." }, { status: 404 });
  if (out.kind === "bad") {
    const msg = REASON[out.reason] ?? "That code is not right.";
    return NextResponse.json({ error: out.reason === "wrong" && out.attemptsLeft != null ? `${msg} ${out.attemptsLeft} tries left.` : msg }, { status: 400 });
  }
  if (out.kind === "choose") return NextResponse.json({ choose: out.people });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(CLIENT_COOKIE, out.cookie, cookieOptions);
  return res;
}
