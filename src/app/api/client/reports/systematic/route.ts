/** GET /api/client/reports/systematic — the client's SIPs, STPs and SWPs (PDF). */
import type { NextRequest } from "next/server";
import { loadSips } from "@/lib/client-portal/data";
import { serveTableReport } from "@/lib/client-portal/report-route";
import { loadTransfers, systematicReport } from "@/lib/client-portal/reports";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return serveTableReport(req, "sip_stp_swp", (read, who) => read(async (tx) => {
    const sips = await loadSips(tx, who.investorId);
    return { report: systematicReport(sips, await loadTransfers(tx, who.investorId)) };
  }));
}
