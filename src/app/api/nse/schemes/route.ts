/**
 * GET /api/nse/schemes?q=&for=purchase|redemption|sip — search the firm's NSE
 * scheme list (name, scheme code or ISIN) for the order forms. 25 at most.
 * With no match it also says whether the firm's list is loaded at all, and
 * NSE's last error, so the form can load it there instead of a dead end.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { requireSession } from "@/lib/auth/session";
import { withTenant } from "@/db/client";
import { nseSchemes } from "@/db/schema/nse";
import { getNseState } from "@/lib/kyc/credentials";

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
  const out = await withTenant(session.tenantId, async (tx) => {
    const rows = await tx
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
      .orderBy(asc(nseSchemes.schemeName), sql`${nseSchemes.minPurchase} NULLS LAST`)
      .limit(25);
    if (rows.length) return { schemes: rows };
    const [c] = await tx.select({ n: sql<number>`count(*)::int` }).from(nseSchemes).where(eq(nseSchemes.tenantId, session.tenantId));
    const state = await getNseState(tx, session.tenantId);
    return { schemes: rows, listLoaded: Number(c?.n ?? 0) > 0, lastError: state.lastSchemeError ?? null };
  });
  return NextResponse.json(out);
}
