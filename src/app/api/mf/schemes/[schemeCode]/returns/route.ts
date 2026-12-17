import { handleApiError } from "@/lib/api/error-handler";
/**
 * GET /api/mf/schemes/[schemeCode]/returns
 *
 * Trailing point-to-point returns for a scheme, computed live from the full
 * mfapi.in NAV history (lib/mf/scheme-performance — the same maths a
 * proposal's past returns use). Periods < 1y are absolute; ≥ 1y annualised.
 * Used by the Review of Investments calculator and the proposal builder.
 *
 *   → { schemeCode, schemeName, amc, category, latestNav, navDate,
 *       returns: { m1, m3, m6, y1, y3, y5, y10, si },   // % or null
 *       performance }                                   // what a proposal line keeps
 */

import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { loadNavPoints, performanceFrom, trailingReturns } from "@/lib/mf/scheme-performance";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ schemeCode: string }> }) {
  const { schemeCode } = await params;
  try {
    await requireSession();
    const code = String(schemeCode).replace(/[^0-9A-Za-z]/g, "").slice(0, 20);
    if (!code) return NextResponse.json({ error: "invalid scheme code" }, { status: 400 });

    const loaded = await loadNavPoints(code);
    if (!loaded || loaded.points.length === 0) {
      return NextResponse.json({ error: "no NAV history" }, { status: 404 });
    }
    const { points, meta } = loaded;
    if (points.length < 2) return NextResponse.json({ error: "insufficient history" }, { status: 404 });

    const latest = points[points.length - 1];
    return NextResponse.json({
      schemeCode: code,
      schemeName: meta.schemeName ?? code,
      amc: meta.fundHouse ?? null,
      category: meta.category ?? null,
      latestNav: latest.nav,
      navDate: new Date(latest.t).toISOString().slice(0, 10),
      returns: trailingReturns(points),
      performance: performanceFrom(code, meta.schemeName, points),
    });
  } catch (err: any) {
    return handleApiError(err);
  }
}
