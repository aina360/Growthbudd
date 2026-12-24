/** GET /api/client/reports/past?on=2026-03-31 — the client's funds as they stood on a past date (PDF). */
import type { NextRequest } from "next/server";
import { loadValuation } from "@/lib/client-portal/data";
import { navsOn } from "@/lib/client-portal/portfolio";
import { portfolioOn } from "@/lib/client-portal/portfolio-core";
import { serveTableReport } from "@/lib/client-portal/report-route";
import { pastReport } from "@/lib/client-portal/reports";
import { istToday } from "@/lib/finance/month-end-dates";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const on = req.nextUrl.searchParams.get("on") ?? "";
  return serveTableReport(req, "portfolio_on_date", async (read, who) => {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(on) && !Number.isNaN(Date.parse(on)) && new Date(on).toISOString().slice(0, 10) === on;
    if (!real || on >= istToday()) return { error: "Choose a date before today." };
    const { holdings } = await read((tx) => loadValuation(tx, who.investorId));
    // Over the network, so between the two transactions.
    const navs = await navsOn(holdings, on);
    return { report: pastReport(portfolioOn(holdings, on, (code) => navs.get(code) ?? null), on), meta: { on } };
  });
}
