/**
 * GET /api/nse/schemes?q=&for=purchase|redemption|sip — search the firm's NSE
 * scheme list (name, scheme code or ISIN) for the order forms. 25 at most.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, ilike, or, type SQL } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { nseSchemes } from "@/db/schema/nse";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await requireSession();
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  const purpose = req.nextUrl.searchParams.get("for");
  if (q.length < 2) return NextResponse.json({ schemes: [] });
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/\s+/g, "%")}%`;
  const filters: SQL[] = [eq(nseSchemes.tenantId, session.tenantId)];
  const match = or(ilike(nseSchemes.schemeName, like), ilike(nseSchemes.schemeCode, like), ilike(nseSchemes.isin, like));
  if (match) filters.push(match);
  if (purpose === "purchase") filters.push(eq(nseSchemes.purchaseAllowed, true));
  if (purpose === "redemption") filters.push(eq(nseSchemes.redemptionAllowed, true));
  if (purpose === "sip") filters.push(eq(nseSchemes.sipAllowed, true));
  const rows = await withTenant(session.tenantId, (tx) =>
    tx
      .select({
        schemeCode: nseSchemes.schemeCode,
        schemeName: nseSchemes.schemeName,
        amcCode: nseSchemes.amcCode,
        isin: nseSchemes.isin,
        minPurchase: nseSchemes.minPurchase,
        additionalMinPurchase: nseSchemes.additionalMinPurchase,
        maxPurchase: nseSchemes.maxPurchase,
      })
      .from(nseSchemes)
      .where(and(...filters))
      .orderBy(asc(nseSchemes.schemeName))
      .limit(25)
  );
  return NextResponse.json({ schemes: rows });
}
