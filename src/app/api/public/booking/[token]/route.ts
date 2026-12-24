/**
 * POST /api/public/booking/[token] — book a time on someone's booking page.
 *
 * No session: the caller is the public internet, and the token in the link
 * names the person whose calendar it is. The meeting is written in that firm's
 * scope (withTenant); the system read is only the token lookup.
 *
 * Abuse controls, as on the complaint form:
 *   - a per-IP brake (20/hour), wide because mobile networks share addresses;
 *   - a per-link brake (30/hour), so a link cannot be used to fill a calendar;
 *   - a honeypot field, answered with a fake success so a bot learns nothing.
 *
 * 409 = the time has gone; the answer carries the times still free.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders } from "@/lib/audit";
import { bookSlot } from "@/lib/booking/book";
import { resolveBookingPage } from "@/lib/booking/page";
import { parseBookingSubmission } from "@/lib/booking/submission";
import { enforce, enforceLinkToken } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const limited = enforce(req, "booking.submit", { limit: 20, windowSec: 60 * 60 }) ?? enforceLinkToken("booking.submit", token, 30);
  if (limited) return limited;

  const raw = await req.json().catch(() => null);
  const parsed = parseBookingSubmission(raw);
  if (parsed.kind === "trap") return NextResponse.json({ ok: true, start: raw?.start ?? null, location: null }, { status: 201 });
  if (parsed.kind === "invalid") return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const page = await resolveBookingPage(token);
    if (!page) {
      return NextResponse.json({ error: "This booking link is not available. Please contact the firm directly." }, { status: 404 });
    }
    if (page.settings.mode === "client_place" && !parsed.value.address) {
      return NextResponse.json({ error: "Please enter the address to meet at." }, { status: 400 });
    }
    const meta = clientMetaFromHeaders(req.headers);
    const r = await withTenant(page.firm.tenantId, (tx) => bookSlot(tx, page, parsed.value, meta));
    if (!r.ok) {
      return NextResponse.json({ error: "That time has just been taken. Please choose another.", days: r.days }, { status: 409 });
    }
    return NextResponse.json(r, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
