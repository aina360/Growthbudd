/**
 * GET /api/public/booking/[token]/slots — the times this booking page offers.
 *
 * No session: the token in the link names the person (lib/booking/page.ts).
 * Answers start times only — nothing about what fills the rest of the
 * calendar. Rate-limited per IP and per link.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { handleApiError } from "@/lib/api/error-handler";
import { freeDays } from "@/lib/booking/book";
import { resolveBookingPage } from "@/lib/booking/page";
import { enforce, enforceLinkToken, PUBLIC_LINK_IP_CEILING } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const limited = enforce(req, "booking.slots", PUBLIC_LINK_IP_CEILING) ?? enforceLinkToken("booking.slots", token, 600);
  if (limited) return limited;
  try {
    const page = await resolveBookingPage(token);
    if (!page) return NextResponse.json({ error: "This booking link is not available." }, { status: 404 });
    const days = await withTenant(page.firm.tenantId, (tx) => freeDays(tx, page));
    return NextResponse.json({ days });
  } catch (err) {
    return handleApiError(err);
  }
}
