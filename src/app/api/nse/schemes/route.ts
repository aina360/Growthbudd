/**
 * GET /api/nse/schemes?q=&for=purchase|redemption|sip — search the firm's NSE
 * scheme list (name, scheme code or ISIN) for the order forms. 25 at most.
 * NSE lists one fund under several codes by amount; each fund comes once here
 * (its plain code) and placeOrder picks the code for the amount. &amc= keeps to
 * one fund house (a switch or STP cannot leave it).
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
  const amc = (req.nextUrl.searchParams.get("amc") ?? "").trim().slice(0, 40);
  if (amc) filters.push(eq(nseSchemes.amcCode, amc));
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
        sipRules: nseSchemes.sipRules,
      })
      .from(nseSchemes)
      .where(and(...filters))
      .orderBy(asc(nseSchemes.schemeName), sql`(${nseSchemes.schemeCode} ~* '-L[01]$')`, sql`${nseSchemes.minPurchase} NULLS LAST`)
      .limit(120);
    const seen = new Set<string>();
    const funds = rows.filter((r) => {
      const k = r.isin || r.schemeName;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (funds.length) return { schemes: funds.slice(0, 25) };
    const [c] = await tx.select({ n: sql<number>`count(*)::int` }).from(nseSchemes).where(eq(nseSchemes.tenantId, session.tenantId));
    const state = await getNseState(tx, session.tenantId);
    return { schemes: rows, listLoaded: Number(c?.n ?? 0) > 0, lastError: state.lastSchemeError ?? null };
  });
  return NextResponse.json(out);
}
