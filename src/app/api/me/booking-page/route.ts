/**
 * The signed-in person's own booking page (/book/<token>).
 *
 *   GET   — its settings and link.
 *   PATCH — change any of them, switch it on or off, or { newLink: true } to
 *           replace the link (the old one stops working at once).
 *
 * Own record only: every read and write is pinned to session.userId. It takes
 * the same permission as booking a meeting in the CRM, since that is what the
 * page does on the person's behalf.
 */

import { NextRequest, NextResponse } from "next/server";
import { withTenant } from "@/db/client";
import { bookingPages } from "@/db/schema";
import { handleApiError } from "@/lib/api/error-handler";
import { clientMetaFromHeaders, recordAudit } from "@/lib/audit";
import { assertActiveLicense } from "@/lib/auth/license";
import { requireAny } from "@/lib/auth/rbac";
import { requireSession } from "@/lib/auth/session";
import { BOOKING_CAPS, loadMyBookingPage, newBookingToken, toMyBookingPage } from "@/lib/booking/page";
import { BookingSettingsPatch, DEFAULT_BOOKING_SETTINGS } from "@/lib/booking/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireSession();
    requireAny(session.roles, [...BOOKING_CAPS], session.permissions);
    const page = await withTenant(session.tenantId, (tx) => loadMyBookingPage(tx, session.tenantId, session.userId));
    return NextResponse.json({ page });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await requireSession();
    requireAny(session.roles, [...BOOKING_CAPS], session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);
    const parsed = BookingSettingsPatch.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid settings", issues: parsed.error.issues }, { status: 400 });
    }
    const { newLink, ...changes } = parsed.data;

    const page = await withTenant(session.tenantId, async (tx) => {
      const [row] = await tx
        .insert(bookingPages)
        .values({
          ...DEFAULT_BOOKING_SETTINGS,
          ...changes,
          tenantId: session.tenantId,
          userId: session.userId,
          token: newBookingToken(),
        })
        .onConflictDoUpdate({
          target: [bookingPages.tenantId, bookingPages.userId],
          set: { ...changes, ...(newLink ? { token: newBookingToken() } : {}), updatedAt: new Date() },
        })
        .returning();
      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: newLink ? "booking_page.new_link" : "booking_page.update",
        entityType: "booking_page",
        entityId: row.id,
        after: changes,
        ...clientMetaFromHeaders(req.headers),
      });
      return toMyBookingPage(row);
    });
    return NextResponse.json({ page });
  } catch (err) {
    return handleApiError(err);
  }
}
