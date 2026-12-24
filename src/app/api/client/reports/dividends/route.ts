/** GET /api/client/reports/dividends?fy=2026 — dividends paid and reinvested in a financial year (PDF). */
import type { NextRequest } from "next/server";
import { serveTableReport } from "@/lib/client-portal/report-route";
import { dividendReport } from "@/lib/client-portal/reports";
import { loadDividendDetail, parseFy } from "@/lib/tax/firm-gains";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const fy = parseFy(req.nextUrl.searchParams.get("fy") ?? undefined);
  return serveTableReport(req, "dividends", async (read, who) => ({
    report: dividendReport(await read((tx) => loadDividendDetail(tx, { ...who, fy })), fy), meta: { fy },
  }));
}
