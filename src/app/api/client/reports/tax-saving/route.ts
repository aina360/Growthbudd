/** GET /api/client/reports/tax-saving?fy=2026 — ELSS bought in a financial year, with each lock-in's end (PDF). */
import type { NextRequest } from "next/server";
import { loadValuation } from "@/lib/client-portal/data";
import { loadNavFacts } from "@/lib/client-portal/portfolio";
import { elssPurchases } from "@/lib/client-portal/portfolio-core";
import { serveTableReport } from "@/lib/client-portal/report-route";
import { elssReport } from "@/lib/client-portal/reports";
import { parseFy } from "@/lib/tax/firm-gains";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const fy = parseFy(req.nextUrl.searchParams.get("fy") ?? undefined);
  return serveTableReport(req, "tax_saving", (read, who) => read(async (tx) => {
    const { holdings } = await loadValuation(tx, who.investorId);
    return { report: elssReport(elssPurchases(holdings, await loadNavFacts(tx, holdings), fy), fy), meta: { fy } };
  }));
}
