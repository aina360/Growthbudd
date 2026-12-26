/**
 * POST /api/client/auth/send — text or email a sign-in code (client login, 0364).
 *
 * The answer never says whether the number is on record: a stranger typing
 * numbers must not learn who is a client of the firm. A code goes out only
 * when the mobile / email matches a live client the firm has not switched off,
 * but every number takes the same path up to the answer (lib/client-portal/
 * codes.ts), and the code is sent after it, so neither a second try nor the
 * time taken gives a client away.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { enforce } from "@/lib/rate-limit";
import { CODE_RESEND_SEC, maskDestination, readContact } from "@/lib/client-portal/core";
import { issueCode, deliverCode } from "@/lib/client-portal/codes";
import { findClientsByContact } from "@/lib/client-portal/family";
import { loadClientFirm } from "@/lib/client-portal/firm";

export const dynamic = "force-dynamic";

const Body = z.object({ firmId: z.string().uuid(), contact: z.string().trim().min(5).max(254) });

export async function POST(req: NextRequest) {
  const limited = enforce(req, "client.login.send", { limit: 10, windowSec: 600 });
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Enter your registered mobile number or email." }, { status: 400 });
  const contact = readContact(parsed.data.contact);
  if (!contact) return NextResponse.json({ error: "Enter a 10-digit mobile number or an email address." }, { status: 400 });
  const { firmId } = parsed.data;

  try {
    const out = await withTenant(firmId, async (tx) => {
      const firm = await loadClientFirm(tx, firmId);
      if (!firm || !firm.enabled) return { kind: "off" as const };
      const matches = await findClientsByContact(tx, firmId, contact.channel, contact.destination);
      const issued = await issueCode(tx, firmId, contact.channel, contact.destination, matches.length > 0);
      if (issued.status !== "issued") return { kind: issued.status, waitSec: issued.waitSec };
      return { kind: "ok" as const, code: issued.code, firm };
    });
    if (out.kind === "off") return NextResponse.json({ error: "Client login is not available for this firm." }, { status: 404 });
    if (out.kind === "wait" || out.kind === "too_many") {
      return NextResponse.json(
        { error: out.kind === "wait" ? `Please wait ${out.waitSec} seconds before asking for another code.` : "Too many codes asked for. Try again in an hour.", retryInSeconds: out.waitSec },
        { status: 429 },
      );
    }
    const { code, firm } = out;
    if (code) {
      after(() => withTenant(firmId, (tx) => deliverCode(tx, {
        tenantId: firmId, channel: contact.channel, destination: contact.destination, code,
        firmName: firm.name, logoUrl: firm.logoUrl,
      })).catch((e) => console.error("[client-login/send] delivery failed:", (e as Error)?.message ?? e)));
    }
    return NextResponse.json({ ok: true, sentTo: maskDestination(contact.channel, contact.destination), resendInSeconds: CODE_RESEND_SEC });
  } catch (e) {
    console.error("[client-login/send]", (e as Error)?.message ?? e);
    return NextResponse.json({ error: "Could not send the code. Please try again." }, { status: 500 });
  }
}
