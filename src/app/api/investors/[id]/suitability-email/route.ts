/**
 * GET /api/investors/[id]/suitability-email
 *   → { noPortfolioValue, riskCategory, band, profiledOn, provisional }
 *
 * What a send dialog needs to know before sending a suitability note: whether
 * the equity share and schemes must be typed in (no portfolio value in the CRM),
 * and what the email will say about the client's risk profile. The send itself
 * is the ordinary template send, /api/comms/email-thread.
 */

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error-handler";
import { assertThreadAccess } from "@/lib/comms/inbox-scope";
import { investors } from "@/db/schema";
import { loadClientLinkTokens, wantsClientLinkTokens } from "@/lib/comms/client-links";
import { loadExposureBook } from "@/lib/investors/exposure-book";
import { assetClassExposure } from "@/lib/investors/asset-class";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await params;
    const data = await withTenant(session.tenantId, async (tx) => {
      await assertThreadAccess(tx, session, "investor", id);
      const [inv] = await tx
        .select({ provisional: investors.riskProfileProvisional })
        .from(investors)
        .where(and(eq(investors.id, id), eq(investors.tenantId, session.tenantId)))
        .limit(1);
      if (!inv) return null;
      const book = await loadExposureBook(tx, session.tenantId, id);
      // Exactly what the email will print.
      const tokens = await loadClientLinkTokens(tx, {
        tenantId: session.tenantId,
        subjectType: "investor",
        subjectId: id,
        want: wantsClientLinkTokens("risk.category suitability.band"),
      });
      return {
        noPortfolioValue: assetClassExposure(book as Parameters<typeof assetClassExposure>[0]).total <= 0,
        riskCategory: tokens["risk.category"]?.trim() || null,
        band: tokens["suitability.band"]?.trim() || null,
        profiledOn: tokens["risk.profiled_on"]?.trim() || null,
        provisional: inv.provisional,
      };
    });
    if (!data) return NextResponse.json({ error: "Client not found." }, { status: 404 });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
